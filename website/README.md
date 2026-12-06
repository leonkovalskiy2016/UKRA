# Сайт завантаження UKRA

Готовий статичний сайт для GitHub Pages. Уся сторінка знаходиться в папці `dist`, збірка не потрібна.

## Завантаження застосунку

Кнопки автоматично ведуть у GitHub Release `v0.5.0` на два окремі файли:

```text
UKRA-0.5.0-Windows-x64.exe
UKRA-0.5.0-mac-universal.zip
```

Windows і macOS потребують різних збірок. Mac ZIP універсальний для Intel та Apple Silicon, але без Apple-підпису, тому для першого запуску треба скористатися правим кліком → Open.

Workflow `.github/workflows/release.yml` збирає обидва файли на Windows та macOS runner і публікує їх у Release.

## Публікація через GitHub Pages

1. Надішліть увесь репозиторій UKRA в гілку `main`.
2. Workflow `Publish website` автоматично публікує `website/dist`.
3. Створіть і надішліть тег релізу:

```powershell
git tag v0.5.0
git push origin v0.5.0
```

4. Дочекайтеся workflow `Build Windows and Mac release`.

Адреса сайту з’явиться у завершеному workflow Pages.

## Локальний перегляд

Найпростіше запустити локальний сервер у папці `dist`:

```powershell
cd dist
python -m http.server 8080
```

Після цього відкрийте `http://localhost:8080`.
