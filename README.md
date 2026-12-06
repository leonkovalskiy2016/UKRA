# UKRA Desktop 0.5.0

Чорновий настільний застосунок для локальних кодових проєктів і таблиць.

## Можливості

- локальні code projects для 11 мов;
- керування файлами, пошук і заміна;
- ізольований запуск JavaScript із панеллю Output;
- пошук, сортування, pin, rename і duplicate проєктів;
- UKRA Sheet із формулами, Undo/Redo та вставленням даних з Excel;
- Document із форматуванням, лічильником слів та TXT/HTML export;
- Task board із Kanban-колонками, пріоритетами й drag-and-drop;
- Design — графічний редактор з текстом, фігурами, зображеннями, шарами, resize, Undo/Redo та PNG export;
- імпорт і експорт CSV, а також формат `.ukra`;
- налаштування оформлення зі Standard і Native дизайнами, трьома акцентами та компактним режимом;
- системна, світла й темна теми, керування анімаціями та автоматичним локальним збереженням.

## Запуск для розробки

```powershell
npm install
npm start
```

## Збірки

```powershell
npm run build:win
```

На macOS універсальний ZIP для Intel та Apple Silicon збирається командою:

```bash
npm run build:mac
```

Workflow `Build Windows and Mac release` автоматично створює обидва файли в GitHub Release після надсилання тегу `v*`.
