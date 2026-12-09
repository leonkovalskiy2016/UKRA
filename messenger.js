(() => {
  'use strict';

  const PROFILE_KEY = 'ukra-messenger-profile-v1';
  const DATA_PREFIX = 'ukra-messenger-data-v1:';
  const PROTOCOL_VERSION = 1;
  const MAX_MESSAGES = 1000;
  const $m = selector => document.querySelector(selector);
  const $$m = selector => [...document.querySelectorAll(selector)];

  const messenger = {
    profile: loadJson(PROFILE_KEY, null),
    conversations: [],
    activeId: null,
    peer: null,
    peerReady: false,
    connections: new Map(),
    currentCall: null,
    pendingCall: null,
    localStream: null,
    connectingProfile: false,
    deliveryTimers: new Map(),
    retryTimer: null,
    soundContext: null,
    ringtoneTimer: null
  };

  function loadJson(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key) || '') || fallback; } catch { return fallback; }
  }

  function normalizeNickname(value) {
    return String(value || '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
  }

  function cleanNickname(value) {
    return String(value || '').normalize('NFKC').trim().replace(/\s+/g, ' ').slice(0, 32);
  }

  function nicknameError(value) {
    const nickname = cleanNickname(value);
    if (nickname.length < 3) return 'Нікнейм має містити щонайменше 3 символи.';
    if (nickname.length > 32) return 'Нікнейм задовгий.';
    if (/[,\u0000-\u001f\u007f]/u.test(nickname)) return 'Не використовуйте коми або службові символи.';
    return '';
  }

  function dataKey() {
    return DATA_PREFIX + encodeURIComponent(normalizeNickname(messenger.profile?.nickname));
  }

  function loadMessengerData() {
    const saved = messenger.profile ? loadJson(dataKey(), {}) : {};
    messenger.conversations = Array.isArray(saved.conversations) ? saved.conversations.map(sanitizeConversation).filter(Boolean) : [];
    messenger.activeId = null;
  }

  function sanitizeConversation(value) {
    if (!value || typeof value !== 'object') return null;
    const kind = value.kind === 'group' ? 'group' : 'direct';
    const name = cleanNickname(value.name || (kind === 'group' ? 'Група' : 'Користувач'));
    const members = Array.isArray(value.members) ? [...new Set(value.members.map(cleanNickname).filter(Boolean))].slice(0, 30) : [];
    return {
      id: String(value.id || `${kind}:${normalizeNickname(name)}`).slice(0, 160),
      kind,
      name,
      members,
      messages: (Array.isArray(value.messages) ? value.messages : []).slice(-MAX_MESSAGES).map(sanitizeMessage).filter(Boolean),
      updatedAt: Number(value.updatedAt) || Date.now(),
      unread: Math.max(0, Number(value.unread) || 0)
    };
  }

  function sanitizeMessage(value) {
    if (!value || typeof value !== 'object') return null;
    return {
      id: String(value.id || messageId()).slice(0, 120),
      from: cleanNickname(value.from || 'Користувач'),
      text: String(value.text || '').slice(0, 4000),
      sentAt: Number(value.sentAt) || Date.now(),
      status: ['sending', 'delivered', 'failed', 'received'].includes(value.status) ? value.status : 'received'
    };
  }

  function persistMessenger() {
    if (!messenger.profile) return;
    localStorage.setItem(dataKey(), JSON.stringify({ conversations: messenger.conversations }));
  }

  function messageId() {
    return `${Date.now().toString(36)}-${crypto.getRandomValues(new Uint32Array(2)).join('-')}`;
  }

  function initials(name) {
    const parts = cleanNickname(name).split(/\s+/).filter(Boolean);
    return (parts.length > 1 ? parts[0][0] + parts[1][0] : (parts[0] || 'U').slice(0, 2)).toLocaleUpperCase();
  }

  function escapeMessengerHtml(value) {
    return String(value || '').replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#039;', '"': '&quot;' })[char]);
  }

  function messengerAudioContext() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return null;
    if (!messenger.soundContext) messenger.soundContext = new AudioContextClass();
    if (messenger.soundContext.state === 'suspended') messenger.soundContext.resume().catch(() => {});
    return messenger.soundContext;
  }

  function playToneSequence(notes, volume = 0.045) {
    const context = messengerAudioContext();
    if (!context) return;
    let cursor = context.currentTime + 0.015;
    notes.forEach(([frequency, duration, pause = 0.04, type = 'sine']) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(frequency, cursor);
      gain.gain.setValueAtTime(0.0001, cursor);
      gain.gain.exponentialRampToValueAtTime(volume, cursor + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, cursor + duration);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(cursor);
      oscillator.stop(cursor + duration + 0.02);
      cursor += duration + pause;
    });
  }

  function playMessengerSound(kind) {
    if (kind === 'sent') playToneSequence([[740, 0.07, 0.025], [980, 0.09, 0]], 0.035);
    else if (kind === 'received') playToneSequence([[880, 0.08, 0.035], [660, 0.12, 0]], 0.04);
    else if (kind === 'incoming-call') playToneSequence([[659, 0.18, 0.08], [880, 0.24, 0]], 0.055);
    else if (kind === 'outgoing-call') playToneSequence([[440, 0.32, 0]], 0.04);
    else if (kind === 'call-ended') playToneSequence([[520, 0.1, 0.035, 'triangle'], [330, 0.2, 0, 'triangle']], 0.05);
  }

  function stopRingtone() {
    if (messenger.ringtoneTimer) clearInterval(messenger.ringtoneTimer);
    messenger.ringtoneTimer = null;
  }

  function startRingtone(kind) {
    stopRingtone();
    const play = () => playMessengerSound(kind);
    play();
    messenger.ringtoneTimer = setInterval(play, kind === 'incoming-call' ? 1400 : 1900);
  }

  async function peerIdFor(nickname) {
    const input = new TextEncoder().encode('ukra-messenger:' + normalizeNickname(nickname));
    const digest = await crypto.subtle.digest('SHA-256', input);
    return 'ukra-' + [...new Uint8Array(digest)].slice(0, 18).map(byte => byte.toString(16).padStart(2, '0')).join('');
  }

  function setConnectionStatus(status, text) {
    const dot = $m('#messengerNetworkDot');
    dot.classList.toggle('online', status === 'online');
    dot.classList.toggle('error', status === 'error');
    $m('#messengerConnectionStatus').textContent = text;
  }

  function updateProfileUI() {
    const nickname = messenger.profile?.nickname;
    $m('#messengerProfileName').textContent = nickname || 'Створити профіль';
    $m('#messengerAvatar').textContent = initials(nickname || 'U');
    if (!nickname) setConnectionStatus('offline', 'Не підключено');
  }

  function setMessengerModal(selector, open) {
    const modal = $m(selector);
    modal.classList.toggle('open', open);
    modal.inert = !open;
    modal.setAttribute('aria-hidden', String(!open));
    document.body.classList.toggle('modal-open', Boolean(document.querySelector('.modal-backdrop.open')));
  }

  function openProfileModal(required = false) {
    $m('#closeMessengerProfileButton').hidden = required && !messenger.profile;
    $m('#messengerNicknameInput').value = messenger.profile?.nickname || '';
    $m('#messengerNicknameHint').textContent = 'Від 3 до 32 символів. Нікнейм зберігається лише на цьому комп\'ютері.';
    $m('#messengerNicknameHint').classList.remove('error');
    setMessengerModal('#messengerProfileModal', true);
    requestAnimationFrame(() => $m('#messengerNicknameInput').focus());
  }

  function closeProfileModal() {
    if (!messenger.profile) return;
    setMessengerModal('#messengerProfileModal', false);
  }

  function showMessenger() {
    window.ukraNavigate?.('messengerView');
    renderMessenger();
    if (!messenger.profile) openProfileModal(true);
    else if (!messenger.peerReady && !messenger.connectingProfile) connectProfile(messenger.profile.nickname, false).catch(() => {});
  }

  function conversationById(id) {
    return messenger.conversations.find(conversation => conversation.id === id);
  }

  function directConversation(nickname, select = false) {
    const clean = cleanNickname(nickname);
    const key = normalizeNickname(clean);
    const id = `direct:${key}`;
    let conversation = conversationById(id);
    if (!conversation) {
      conversation = { id, kind: 'direct', name: clean, members: [clean], messages: [], updatedAt: Date.now(), unread: 0 };
      messenger.conversations.unshift(conversation);
    } else if (clean) conversation.name = clean;
    if (select) selectConversation(id);
    persistMessenger();
    return conversation;
  }

  function ensureGroup(group) {
    let conversation = conversationById(String(group.id));
    if (!conversation) {
      conversation = sanitizeConversation({ ...group, kind: 'group', messages: [], updatedAt: Date.now(), unread: 0 });
      if (conversation) messenger.conversations.unshift(conversation);
    } else {
      conversation.name = String(group.name || conversation.name).slice(0, 48);
      conversation.members = [...new Set([...(conversation.members || []), ...(group.members || []).map(cleanNickname).filter(Boolean)])].slice(0, 30);
    }
    persistMessenger();
    return conversation;
  }

  function selectConversation(id) {
    const conversation = conversationById(id);
    if (!conversation) return;
    messenger.activeId = id;
    conversation.unread = 0;
    persistMessenger();
    renderMessenger();
  }

  function formatConversationTime(timestamp) {
    const date = new Date(timestamp);
    const today = new Date();
    if (date.toDateString() === today.toDateString()) return new Intl.DateTimeFormat('uk-UA', { hour: '2-digit', minute: '2-digit' }).format(date);
    return new Intl.DateTimeFormat('uk-UA', { day: '2-digit', month: '2-digit' }).format(date);
  }

  function formatMessageTime(timestamp) {
    return new Intl.DateTimeFormat('uk-UA', { hour: '2-digit', minute: '2-digit' }).format(new Date(timestamp));
  }

  function conversationPreview(conversation) {
    const last = conversation.messages.at(-1);
    if (!last) return conversation.kind === 'group' ? `${conversation.members.length} учасників` : 'Нова розмова';
    return `${normalizeNickname(last.from) === normalizeNickname(messenger.profile?.nickname) ? 'Ви: ' : ''}${last.text}`;
  }

  function renderConversationList() {
    const host = $m('#messengerConversationList');
    const sorted = [...messenger.conversations].sort((a, b) => b.updatedAt - a.updatedAt);
    host.innerHTML = sorted.length ? sorted.map(conversation => `
      <button class="messenger-conversation ${conversation.kind === 'group' ? 'group' : ''} ${conversation.id === messenger.activeId ? 'active' : ''}" data-messenger-conversation="${escapeMessengerHtml(conversation.id)}">
        <span class="messenger-conversation-avatar">${escapeMessengerHtml(conversation.kind === 'group' ? 'G' : initials(conversation.name))}</span>
        <span class="messenger-conversation-main"><b>${escapeMessengerHtml(conversation.name)}</b><small>${escapeMessengerHtml(conversationPreview(conversation))}</small></span>
        <span class="messenger-conversation-meta"><span>${formatConversationTime(conversation.updatedAt)}</span>${conversation.unread ? `<i>${Math.min(99, conversation.unread)}</i>` : ''}</span>
      </button>`).join('') : '<p class="messenger-list-empty">Поки що немає чатів.<br>Знайдіть когось за нікнеймом.</p>';
    const unread = messenger.conversations.reduce((total, conversation) => total + conversation.unread, 0);
    const badge = $m('#messengerUnreadBadge');
    badge.hidden = !unread;
    badge.textContent = unread > 9 ? '9+' : String(unread || '');
  }

  function renderMessages(conversation) {
    const host = $m('#messengerMessages');
    if (!conversation.messages.length) {
      host.innerHTML = `<div class="messenger-welcome"><div class="messenger-welcome-icon">${conversation.kind === 'group' ? 'G' : escapeMessengerHtml(initials(conversation.name))}</div><h2>Почніть розмову</h2><p>${conversation.kind === 'group' ? 'Напишіть перше повідомлення учасникам групи.' : `Надішліть повідомлення користувачу ${escapeMessengerHtml(conversation.name)}.`}</p></div>`;
      return;
    }
    let lastDay = '';
    host.innerHTML = conversation.messages.map(message => {
      const day = new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'long' }).format(new Date(message.sentAt));
      const divider = day !== lastDay ? `<div class="messenger-day-divider">${escapeMessengerHtml(day)}</div>` : '';
      lastDay = day;
      const mine = normalizeNickname(message.from) === normalizeNickname(messenger.profile?.nickname);
      const status = mine ? (message.status === 'failed' ? '<span class="failed">не доставлено</span>' : message.status === 'sending' ? '<span>надсилання…</span>' : '<span>✓</span>') : '';
      return `${divider}<div class="messenger-message-row ${mine ? 'mine' : ''}"><div class="messenger-message-bubble">${conversation.kind === 'group' && !mine ? `<span class="messenger-message-author">${escapeMessengerHtml(message.from)}</span>` : ''}<p class="messenger-message-text">${escapeMessengerHtml(message.text)}</p><div class="messenger-message-meta"><span>${formatMessageTime(message.sentAt)}</span>${status}</div></div></div>`;
    }).join('');
    requestAnimationFrame(() => { host.scrollTop = host.scrollHeight; });
  }

  function connectionFor(nickname) {
    const connection = messenger.connections.get(normalizeNickname(nickname));
    return connection?.open ? connection : null;
  }

  function renderActiveConversation() {
    const conversation = conversationById(messenger.activeId);
    $m('#messengerWelcome').hidden = Boolean(conversation);
    $m('#messengerActiveChat').hidden = !conversation;
    if (!conversation) return;
    $m('#messengerChatTitle').textContent = conversation.name;
    $m('#messengerChatAvatar').textContent = conversation.kind === 'group' ? 'G' : initials(conversation.name);
    const online = conversation.kind === 'direct' && Boolean(connectionFor(conversation.name));
    $m('#messengerChatStatus').textContent = conversation.kind === 'group' ? `${conversation.members.length} учасників` : online ? 'онлайн · P2P' : 'підключення під час надсилання';
    $m('#messengerAudioCallButton').disabled = conversation.kind !== 'direct' || !messenger.peerReady;
    $m('#messengerVideoCallButton').disabled = conversation.kind !== 'direct' || !messenger.peerReady;
    renderMessages(conversation);
  }

  function renderMessenger() {
    updateProfileUI();
    renderConversationList();
    renderActiveConversation();
  }

  async function validateRemoteIdentity(peerId, nickname) {
    if (!nickname || nicknameError(nickname)) return false;
    return peerId === await peerIdFor(nickname);
  }

  function wireConnection(connection, expectedNickname = '') {
    let remoteNickname = cleanNickname(expectedNickname || connection.metadata?.nickname || '');
    if (remoteNickname) messenger.connections.set(normalizeNickname(remoteNickname), connection);

    connection.on('open', () => {
      remoteNickname = cleanNickname(remoteNickname || connection.metadata?.nickname || '');
      if (remoteNickname) messenger.connections.set(normalizeNickname(remoteNickname), connection);
      connection.send({ type: 'hello', version: PROTOCOL_VERSION, nickname: messenger.profile.nickname });
      renderMessenger();
    });

    connection.on('data', async payload => {
      if (!payload || typeof payload !== 'object') return;
      if (payload.type === 'hello') {
        const claimed = cleanNickname(payload.nickname);
        if (!(await validateRemoteIdentity(connection.peer, claimed))) return connection.close();
        remoteNickname = claimed;
        messenger.connections.set(normalizeNickname(claimed), connection);
        renderMessenger();
        return;
      }
      const sender = cleanNickname(payload.from || remoteNickname || connection.metadata?.nickname);
      if (!(await validateRemoteIdentity(connection.peer, sender))) return connection.close();
      remoteNickname = sender;
      messenger.connections.set(normalizeNickname(sender), connection);
      handlePeerPayload(payload, sender, connection);
    });

    const remove = () => {
      if (remoteNickname && messenger.connections.get(normalizeNickname(remoteNickname)) === connection) messenger.connections.delete(normalizeNickname(remoteNickname));
      renderMessenger();
    };
    connection.on('close', remove);
    connection.on('error', remove);
  }

  function waitForPeerReady(timeout = 12000) {
    if (messenger.peerReady) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const started = Date.now();
      const timer = setInterval(() => {
        if (messenger.peerReady) { clearInterval(timer); resolve(); }
        else if (Date.now() - started > timeout) { clearInterval(timer); reject(new Error('Сервер зв\'язку не відповідає.')); }
      }, 100);
    });
  }

  async function ensureConnection(nickname, timeout = 10000) {
    const clean = cleanNickname(nickname);
    if (normalizeNickname(clean) === normalizeNickname(messenger.profile?.nickname)) throw new Error('Це ваш власний нікнейм.');
    const existing = connectionFor(clean);
    if (existing) return existing;
    await waitForPeerReady();
    const peerId = await peerIdFor(clean);
    const connection = messenger.peer.connect(peerId, { reliable: true, metadata: { nickname: messenger.profile.nickname, version: PROTOCOL_VERSION } });
    wireConnection(connection, clean);
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = callback => value => { if (settled) return; settled = true; clearTimeout(timer); callback(value); };
      const timer = setTimeout(finish(reject), timeout, new Error('Користувач не в мережі або не знайдений.'));
      connection.on('open', finish(resolve));
      connection.on('error', finish(reject));
      connection.on('close', () => finish(reject)(new Error('Не вдалося підключитися.')));
    });
  }

  async function connectProfile(nickname, persist = true) {
    if (!window.Peer) throw new Error('Модуль зв\'язку не завантажився.');
    const clean = cleanNickname(nickname);
    const error = nicknameError(clean);
    if (error) throw new Error(error);
    messenger.connectingProfile = true;
    messenger.peerReady = false;
    setConnectionStatus('offline', 'Підключення…');
    if (messenger.peer) messenger.peer.destroy();
    messenger.connections.clear();
    const peerId = await peerIdFor(clean);
    const peer = new window.Peer(peerId, { debug: 0 });
    messenger.peer = peer;

    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => fail(new Error('Не вдалося підключитися до мережі.')), 15000);
      const fail = errorValue => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        messenger.connectingProfile = false;
        messenger.peerReady = false;
        setConnectionStatus('error', 'Помилка мережі');
        reject(errorValue instanceof Error ? errorValue : new Error('Помилка мережі.'));
      };
      peer.on('open', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const changed = normalizeNickname(messenger.profile?.nickname) !== normalizeNickname(clean);
        messenger.profile = { nickname: clean };
        if (persist) localStorage.setItem(PROFILE_KEY, JSON.stringify(messenger.profile));
        if (changed) loadMessengerData();
        messenger.peerReady = true;
        messenger.connectingProfile = false;
        setConnectionStatus('online', 'Онлайн');
        renderMessenger();
        setTimeout(retryPendingMessages, 800);
        resolve();
      });
      peer.on('connection', async connection => {
        const claimed = cleanNickname(connection.metadata?.nickname || '');
        if (!(await validateRemoteIdentity(connection.peer, claimed))) return connection.close();
        wireConnection(connection, claimed);
      });
      peer.on('call', handleIncomingCall);
      peer.on('disconnected', () => {
        messenger.peerReady = false;
        setConnectionStatus('offline', 'Перепідключення…');
        if (!peer.destroyed) setTimeout(() => { try { peer.reconnect(); } catch {} }, 1200);
      });
      peer.on('error', peerError => {
        if (peerError?.type === 'unavailable-id') fail(new Error('Цей нікнейм уже використовується онлайн. Оберіть інший.'));
        else if (peerError?.type === 'peer-unavailable') return;
        else if (!settled) fail(new Error('Не вдалося підключитися: ' + (peerError?.type || 'мережева помилка')));
        else {
          setConnectionStatus('error', 'Зв\'язок перервано');
          window.ukraToast?.('Помилка Messenger: ' + (peerError?.type || 'мережа'));
        }
      });
    });
  }

  function addIncomingMessage(conversation, payload, sender) {
    const message = sanitizeMessage({ id: payload.id, from: sender, text: payload.text, sentAt: payload.sentAt, status: 'received' });
    if (!message?.text || conversation.messages.some(item => item.id === message.id)) return;
    conversation.messages.push(message);
    conversation.messages = conversation.messages.slice(-MAX_MESSAGES);
    conversation.updatedAt = message.sentAt;
    const messengerVisible = $m('#messengerView').classList.contains('active');
    if (messenger.activeId !== conversation.id || !messengerVisible) conversation.unread = (conversation.unread || 0) + 1;
    persistMessenger();
    renderMessenger();
    playMessengerSound('received');
  }

  function clearDeliveryTimer(messageIdValue) {
    const timer = messenger.deliveryTimers.get(String(messageIdValue));
    if (timer) clearTimeout(timer);
    messenger.deliveryTimers.delete(String(messageIdValue));
  }

  function findMessage(messageIdValue) {
    for (const conversation of messenger.conversations) {
      const message = conversation.messages.find(item => item.id === String(messageIdValue));
      if (message) return { conversation, message };
    }
    return null;
  }

  function scheduleDeliveryTimeout(messageIdValue, timeout = 12000) {
    clearDeliveryTimer(messageIdValue);
    messenger.deliveryTimers.set(String(messageIdValue), setTimeout(() => {
      messenger.deliveryTimers.delete(String(messageIdValue));
      const found = findMessage(messageIdValue);
      if (!found || found.message.status !== 'sending') return;
      found.message.status = 'failed';
      persistMessenger();
      renderMessenger();
    }, timeout));
  }

  async function retryPendingMessages() {
    if (!messenger.peerReady || !messenger.profile) return;
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    for (const conversation of messenger.conversations) {
      if (conversation.kind !== 'direct') continue;
      const pending = conversation.messages.filter(message =>
        normalizeNickname(message.from) === normalizeNickname(messenger.profile.nickname)
        && message.sentAt >= cutoff
        && ['sending', 'failed'].includes(message.status)
      );
      if (!pending.length) continue;
      try {
        const connection = await ensureConnection(conversation.name, 6000);
        pending.forEach(message => {
          message.status = 'sending';
          connection.send({ type: 'message', version: PROTOCOL_VERSION, id: message.id, from: messenger.profile.nickname, text: message.text, sentAt: message.sentAt });
          scheduleDeliveryTimeout(message.id);
        });
      } catch {}
    }
    persistMessenger();
    renderMessenger();
  }

  function handlePeerPayload(payload, sender, connection) {
    if (payload.type === 'ack') {
      messenger.conversations.forEach(conversation => {
        const message = conversation.messages.find(item => item.id === String(payload.id));
        if (message) {
          message.status = 'delivered';
          clearDeliveryTimer(message.id);
        }
      });
      persistMessenger();
      renderMessenger();
      return;
    }
    if (payload.type === 'group-invite' && payload.group) {
      const group = ensureGroup(payload.group);
      if (group && messenger.activeId !== group.id) group.unread = Math.max(1, group.unread || 0);
      persistMessenger();
      renderMessenger();
      connection.send({ type: 'ack', id: payload.id, from: messenger.profile.nickname });
      return;
    }
    if (payload.type !== 'message' || typeof payload.text !== 'string') return;
    let conversation;
    if (payload.group?.id) conversation = ensureGroup(payload.group);
    else conversation = directConversation(sender);
    if (!conversation) return;
    addIncomingMessage(conversation, payload, sender);
    connection.send({ type: 'ack', id: payload.id, from: messenger.profile.nickname });
  }

  async function searchUser() {
    if (!messenger.profile) return openProfileModal(true);
    const input = $m('#messengerUserSearch');
    const nickname = cleanNickname(input.value);
    const error = nicknameError(nickname);
    if (error) return window.ukraToast?.(error);
    if (normalizeNickname(nickname) === normalizeNickname(messenger.profile.nickname)) return window.ukraToast?.('Це ваш власний профіль');
    const button = $m('#messengerSearchButton');
    button.disabled = true; button.textContent = '…';
    try {
      await ensureConnection(nickname);
      directConversation(nickname, true);
      input.value = '';
      window.ukraToast?.(`${nickname} знайдено`);
    } catch (searchError) {
      window.ukraToast?.(searchError.message || 'Користувача не знайдено');
    } finally {
      button.disabled = false; button.textContent = '→';
    }
  }

  async function deliverToNickname(nickname, payload) {
    const connection = await ensureConnection(nickname);
    connection.send(payload);
    return true;
  }

  async function sendMessage(event) {
    event.preventDefault();
    const conversation = conversationById(messenger.activeId);
    const input = $m('#messengerMessageInput');
    const text = input.value.trim().slice(0, 4000);
    if (!conversation || !text || !messenger.profile) return;
    const message = { id: messageId(), from: messenger.profile.nickname, text, sentAt: Date.now(), status: 'sending' };
    conversation.messages.push(message);
    conversation.updatedAt = message.sentAt;
    input.value = '';
    resizeComposer();
    persistMessenger();
    renderMessenger();
    playMessengerSound('sent');

    const payload = { type: 'message', version: PROTOCOL_VERSION, id: message.id, from: messenger.profile.nickname, text, sentAt: message.sentAt };
    let targets = [];
    if (conversation.kind === 'direct') targets = [conversation.name];
    else {
      targets = conversation.members.filter(member => normalizeNickname(member) !== normalizeNickname(messenger.profile.nickname));
      payload.group = { id: conversation.id, name: conversation.name, members: conversation.members };
    }
    const results = await Promise.allSettled(targets.map(target => deliverToNickname(target, payload)));
    if (results.some(result => result.status === 'fulfilled')) scheduleDeliveryTimeout(message.id);
    else message.status = 'failed';
    persistMessenger();
    renderMessenger();
    if (message.status === 'failed') window.ukraToast?.('Зараз ніхто з адресатів не в мережі');
  }

  function openGroupModal() {
    if (!messenger.profile) return openProfileModal(true);
    $m('#messengerGroupName').value = '';
    $m('#messengerGroupMembers').value = '';
    $m('#messengerGroupHint').textContent = 'Введіть точні нікнейми через кому.';
    $m('#messengerGroupHint').classList.remove('error');
    setMessengerModal('#messengerGroupModal', true);
    requestAnimationFrame(() => $m('#messengerGroupName').focus());
  }

  function closeGroupModal() { setMessengerModal('#messengerGroupModal', false); }

  async function createGroup() {
    const name = String($m('#messengerGroupName').value || '').trim().slice(0, 48);
    const members = [...new Set($m('#messengerGroupMembers').value.split(',').map(cleanNickname).filter(Boolean))]
      .filter(member => normalizeNickname(member) !== normalizeNickname(messenger.profile.nickname));
    const invalid = members.find(member => nicknameError(member));
    if (!name) return showGroupError('Введіть назву групи.');
    if (invalid) return showGroupError(`Перевірте нікнейм: ${invalid}`);
    if (!members.length) return showGroupError('Додайте хоча б одного учасника.');
    const group = {
      id: `group:${Date.now().toString(36)}-${crypto.getRandomValues(new Uint32Array(1))[0].toString(36)}`,
      kind: 'group',
      name,
      members: [messenger.profile.nickname, ...members],
      messages: [],
      updatedAt: Date.now(),
      unread: 0
    };
    messenger.conversations.unshift(group);
    messenger.activeId = group.id;
    persistMessenger();
    closeGroupModal();
    renderMessenger();
    const invite = { type: 'group-invite', version: PROTOCOL_VERSION, id: messageId(), from: messenger.profile.nickname, group: { id: group.id, name: group.name, members: group.members } };
    const results = await Promise.allSettled(members.map(member => deliverToNickname(member, invite)));
    const online = results.filter(result => result.status === 'fulfilled').length;
    window.ukraToast?.(online ? `Групу створено · онлайн ${online}` : 'Групу створено, учасники зараз офлайн');
  }

  function showGroupError(message) {
    const hint = $m('#messengerGroupHint');
    hint.textContent = message; hint.classList.add('error');
  }

  async function mediaStream(kind) {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Камера й мікрофон недоступні.');
    return navigator.mediaDevices.getUserMedia({ audio: true, video: kind === 'video' });
  }

  async function startCall(kind) {
    const conversation = conversationById(messenger.activeId);
    if (!conversation || conversation.kind !== 'direct' || messenger.currentCall) return;
    try {
      await ensureConnection(conversation.name);
      const stream = await mediaStream(kind);
      const peerId = await peerIdFor(conversation.name);
      const call = messenger.peer.call(peerId, stream, { metadata: { nickname: messenger.profile.nickname, kind, version: PROTOCOL_VERSION } });
      if (!call) { stream.getTracks().forEach(track => track.stop()); throw new Error('Не вдалося розпочати дзвінок.'); }
      beginCall(call, conversation.name, kind, stream, true);
    } catch (error) {
      window.ukraToast?.(error.message || 'Дзвінок не розпочато');
    }
  }

  async function handleIncomingCall(call) {
    const nickname = cleanNickname(call.metadata?.nickname || '');
    const valid = await validateRemoteIdentity(call.peer, nickname);
    if (!valid || messenger.currentCall || messenger.pendingCall) return call.close();
    messenger.pendingCall = { call, nickname, kind: call.metadata?.kind === 'video' ? 'video' : 'audio' };
    $m('#messengerIncomingCaller').textContent = nickname;
    $m('#messengerIncomingAvatar').textContent = initials(nickname);
    $m('#messengerIncomingKind').textContent = messenger.pendingCall.kind === 'video' ? 'ВХІДНИЙ ВІДЕОДЗВІНОК' : 'ВХІДНИЙ АУДІОДЗВІНОК';
    setMessengerModal('#messengerIncomingCallModal', true);
    startRingtone('incoming-call');
    call.on('close', () => closeIncomingCall(true));
  }

  function closeIncomingCall(playEndSound = false) {
    const hadPendingCall = Boolean(messenger.pendingCall);
    messenger.pendingCall = null;
    stopRingtone();
    setMessengerModal('#messengerIncomingCallModal', false);
    if (playEndSound && hadPendingCall) playMessengerSound('call-ended');
  }

  async function acceptIncomingCall() {
    const pending = messenger.pendingCall;
    if (!pending) return;
    try {
      const stream = await mediaStream(pending.kind);
      pending.call.answer(stream);
      closeIncomingCall(false);
      directConversation(pending.nickname, true);
      showMessenger();
      beginCall(pending.call, pending.nickname, pending.kind, stream, false);
    } catch (error) {
      pending.call.close();
      closeIncomingCall();
      window.ukraToast?.(error.message || 'Не вдалося прийняти дзвінок');
    }
  }

  function declineIncomingCall() {
    const pending = messenger.pendingCall;
    closeIncomingCall(true);
    pending?.call.close();
  }

  function beginCall(call, nickname, kind, stream, outgoing) {
    messenger.currentCall = { call, nickname, kind };
    messenger.localStream = stream;
    $m('#messengerCallPanel').hidden = false;
    $m('#messengerCallName').textContent = nickname;
    $m('#messengerCallAvatar').textContent = initials(nickname);
    $m('#messengerCallState').textContent = outgoing ? 'Виклик…' : 'З\'єднання…';
    $m('#messengerCallFallback').classList.remove('hidden');
    $m('#messengerRemoteVideo').srcObject = null;
    $m('#messengerLocalVideo').srcObject = stream;
    $m('#messengerLocalVideo').hidden = kind !== 'video';
    $m('#messengerCameraButton').disabled = kind !== 'video';
    $m('#messengerMuteButton').classList.remove('off');
    $m('#messengerCameraButton').classList.remove('off');
    if (outgoing) startRingtone('outgoing-call');
    call.on('stream', remoteStream => {
      stopRingtone();
      $m('#messengerRemoteVideo').srcObject = remoteStream;
      $m('#messengerCallState').textContent = 'З\'єднано';
      const hasVideo = remoteStream.getVideoTracks().length > 0;
      $m('#messengerCallFallback').classList.toggle('hidden', hasVideo);
    });
    call.on('close', endCall);
    call.on('error', () => { window.ukraToast?.('Дзвінок перервано'); endCall(); });
  }

  function endCall(playEndSound = true) {
    const current = messenger.currentCall;
    messenger.currentCall = null;
    stopRingtone();
    if (current?.call?.open) current.call.close();
    messenger.localStream?.getTracks().forEach(track => track.stop());
    messenger.localStream = null;
    const remote = $m('#messengerRemoteVideo');
    const local = $m('#messengerLocalVideo');
    remote.srcObject?.getTracks?.().forEach(track => track.stop());
    remote.srcObject = null; local.srcObject = null;
    $m('#messengerCallPanel').hidden = true;
    if (current && playEndSound) playMessengerSound('call-ended');
  }

  function toggleTrack(kind, buttonSelector) {
    const track = messenger.localStream?.getTracks().find(item => item.kind === kind);
    if (!track) return;
    track.enabled = !track.enabled;
    $m(buttonSelector).classList.toggle('off', !track.enabled);
  }

  function resizeComposer() {
    const input = $m('#messengerMessageInput');
    input.style.height = 'auto';
    input.style.height = Math.min(120, input.scrollHeight) + 'px';
  }

  async function saveProfile() {
    const input = $m('#messengerNicknameInput');
    const nickname = cleanNickname(input.value);
    const hint = $m('#messengerNicknameHint');
    const error = nicknameError(nickname);
    if (error) { hint.textContent = error; hint.classList.add('error'); return input.focus(); }
    const button = $m('#saveMessengerProfileButton');
    button.disabled = true; button.firstChild.textContent = 'Підключення… ';
    try {
      endCall();
      await connectProfile(nickname, true);
      setMessengerModal('#messengerProfileModal', false);
      window.ukraToast?.(`Профіль @${nickname} готовий`);
    } catch (profileError) {
      hint.textContent = profileError.message || 'Не вдалося створити профіль.';
      hint.classList.add('error');
    } finally {
      button.disabled = false; button.firstChild.textContent = 'Підключитися ';
    }
  }

  function setupMessengerEvents() {
    $$m('[data-open-messenger]').forEach(button => button.addEventListener('click', showMessenger));
    $m('#messengerHomeButton').addEventListener('click', () => window.ukraNavigate?.('homeView'));
    $m('#messengerProfileButton').addEventListener('click', () => openProfileModal(!messenger.profile));
    $m('#closeMessengerProfileButton').addEventListener('click', closeProfileModal);
    $m('#saveMessengerProfileButton').addEventListener('click', saveProfile);
    $m('#messengerNicknameInput').addEventListener('keydown', event => { if (event.key === 'Enter') saveProfile(); });
    $m('#messengerSearchButton').addEventListener('click', searchUser);
    $m('#messengerUserSearch').addEventListener('keydown', event => { if (event.key === 'Enter') searchUser(); });
    $m('#messengerWelcomeSearchButton').addEventListener('click', () => $m('#messengerUserSearch').focus());
    $m('#messengerNewGroupButton').addEventListener('click', openGroupModal);
    $m('#closeMessengerGroupButton').addEventListener('click', closeGroupModal);
    $m('#createMessengerGroupButton').addEventListener('click', createGroup);
    $m('#messengerConversationList').addEventListener('click', event => {
      const button = event.target.closest('[data-messenger-conversation]');
      if (button) selectConversation(button.dataset.messengerConversation);
    });
    $m('#messengerComposer').addEventListener('submit', sendMessage);
    $m('#messengerMessageInput').addEventListener('input', resizeComposer);
    $m('#messengerMessageInput').addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); $m('#messengerComposer').requestSubmit(); }
    });
    $m('#messengerAudioCallButton').addEventListener('click', () => startCall('audio'));
    $m('#messengerVideoCallButton').addEventListener('click', () => startCall('video'));
    $m('#messengerAcceptCallButton').addEventListener('click', acceptIncomingCall);
    $m('#messengerDeclineCallButton').addEventListener('click', declineIncomingCall);
    $m('#messengerHangupButton').addEventListener('click', endCall);
    $m('#messengerMuteButton').addEventListener('click', () => toggleTrack('audio', '#messengerMuteButton'));
    $m('#messengerCameraButton').addEventListener('click', () => toggleTrack('video', '#messengerCameraButton'));
    $m('#messengerProfileModal').addEventListener('click', event => { if (event.target === event.currentTarget) closeProfileModal(); });
    $m('#messengerGroupModal').addEventListener('click', event => { if (event.target === event.currentTarget) closeGroupModal(); });
    window.addEventListener('beforeunload', () => {
      if (messenger.retryTimer) clearInterval(messenger.retryTimer);
      messenger.deliveryTimers.forEach(timer => clearTimeout(timer));
      stopRingtone();
      endCall(false);
      messenger.peer?.destroy();
    });
  }

  function initMessenger() {
    if (messenger.profile && nicknameError(messenger.profile.nickname)) {
      messenger.profile = null;
      localStorage.removeItem(PROFILE_KEY);
    }
    loadMessengerData();
    setupMessengerEvents();
    renderMessenger();
    messenger.retryTimer = setInterval(retryPendingMessages, 45000);
    if (messenger.profile) connectProfile(messenger.profile.nickname, false).catch(() => {});
  }

  initMessenger();
})();
