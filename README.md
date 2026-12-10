# Anobrouser

[Русская версия](#русская-версия)

A local Chromium-based browser shell for websites and HTML files.

## Windows x64 portable edition

Download the ZIP from [Releases](../../releases/latest), extract the entire archive into a folder you can write to, and open `Anobrouser.exe`. The archive includes Electron. You can run the app without installation, Node.js, or administrator privileges. On first launch, Anobrouser creates a `Data` folder next to the executable for local settings and Chromium data. Share the original ZIP to keep that data private.

## Using Anobrouser

Paste a website URL or the full path to an `.html` or `.htm` file into the address bar to open it automatically. If you type the address, press **Enter** or click **Open**. The address bar accepts paths with spaces and paths surrounded by quotes. Clearing the address bar closes the current page.

- **+** or **Ctrl+T** opens a tab. **Ctrl+Tab** and **Ctrl+Shift+Tab** switch tabs, and **Ctrl+W** closes the current tab. Each tab has its own history and session. By default, background tabs retain their page state and keep timers and animations running without standard focus-loss or visibility-change events.
- **F11** toggles browser fullscreen, and **Esc** returns to windowed mode. With default geometry protection, resizing, maximizing, or pressing **F11** scales the page while keeping its viewport size in CSS pixels. Anobrouser adds margins when needed to preserve the aspect ratio.
- **Ctrl+L** selects the address. **F5** or **Ctrl+R** reloads the page.
- **Clear session** closes the site and discards the current profile, including its cookies, storage, and navigation history.

**Site data** opens a separate panel to the right of the browser window. It shows browser API values and the headers of the current tab's 40 most recent outgoing requests. **Settings** opens a full-window settings page. You can choose from eight themes and use the interface in English, Ukrainian, or Russian. English is the default. **Apply** saves protection changes and reloads open pages.

**Live manual controls** under **Protection** adds a mode selector to each item in the side panel and shows fields for custom values where applicable. Changes take effect in open pages without reloading. **Automatic** follows the item's standard protection toggle. Turning off manual controls restores the standard behavior and keeps your custom values in the settings. Permission and WebRTC changes apply to subsequent requests and connections.

**Native API compatibility** under **Protection** is intended for sites that verify browser API descriptors. It uses Chromium's native focus and geometry mechanisms and disables page-level manual substitutions. Network restrictions, permission blocking, popup blocking, download blocking, and private paste remain active. While a site uses HTML fullscreen in this mode, Anobrouser keeps the physical window at the selected standard size and prevents minimizing, maximizing, and resizing so native window geometry stays consistent. Switch to another application or tab when you need to leave the page.

This mode is enabled by default, including after upgrading from version 1.1.0. Browser F11 transitions keep the native page coordinates stable. Disable it only when you need page-level manual substitutions.

By default, **Paste and clipboard** handles **Ctrl+V** and **Shift+Insert** as ordinary text input. The page receives the entered text. Direct access to the system clipboard through the Clipboard API stays blocked even with standard paste. **Custom value** lets you set separate text for the site to read through the API.

By default, sites see one virtual monitor. Under **Screen and window dimensions → Custom value**, you can configure up to eight monitors, set each resolution, and pick the active monitor. The virtual window can fill that monitor, use a fixed size, or follow the physical browser window within the virtual monitor's bounds. The side panel temporarily hides when there is too little room to the right of the browser as you move it.

When a site enters HTML fullscreen, it sees the same standard resolution for the page viewport and the active virtual monitor. Under **Settings → Appearance → Site fullscreen resolution**, the default picks the closest standard size automatically. You can also select a fixed size from 1280 × 720 to 3840 × 2160. In windowed mode, Anobrouser fits the window to the page's aspect ratio within the monitor's work area. Resizing the window scales the image while preserving the selected resolution for the site.

By default, Anobrouser calculates the screen coordinates of mouse events from the pointer's local position in the page or frame and the virtual window position. It measures pointer movement in local coordinates. To restore Chromium's coordinates, enable live manual controls and turn off **Virtual mouse coordinates** under **Pointer leaving the page** in the side panel.

By default, Anobrouser hides standard signals related to focus, visibility, window geometry, and the pointer leaving the page. It strips the `Referer` header and removes its own name from the User-Agent, limits direct UDP in WebRTC, and blocks permission requests for geolocation, the camera, microphone, screen capture, idle detection, and clipboard reads. Site sessions and the request log stay in memory. The portable edition stores theme, language, and protection settings in `Data\preferences.json`.

Sites can see your IP address, network requests, and interactions within the page. They can also analyze pauses and other indirect signals. Some sites that require separate sign-in windows or blocked permissions may work only in part.

## Building from source

Quiet Help is available in the regular Settings page after clicking the Ocean theme seven consecutive times each time Settings is opened. It supports multiple prioritized API profiles with automatic fallback, encrypted provider keys, editable system prompts, configurable hotkeys, Debug mode, and a 1–100% opacity slider for both hint backgrounds and text. Capture exclusion is optional and disabled by default.

On Windows x64 with Node.js 22.12 or newer and Python 3.12, run `npm ci` to install dependencies. Use `npm start` or `Start.cmd` to run the app from source. Run `npm test` to run the Windows tests. Run `npm run build:quiet-help` to build the Python sidecar. Run `npm run package:windows` to build Quiet Help and the portable ZIP in `dist`.

---

## Русская версия

[English version](#anobrouser)

Локальная оболочка на базе Chromium для сайтов и HTML-файлов.

### Портативная версия для Windows x64

Скачайте ZIP-архив из раздела [Releases](../../releases/latest), полностью распакуйте его в папку с правом записи и откройте `Anobrouser.exe`. Electron уже входит в архив. Приложение запускается без установки, Node.js и прав администратора. При первом запуске Anobrouser создаёт папку `Data` рядом с исполняемым файлом для локальных настроек и данных Chromium. Делитесь исходным ZIP-архивом, чтобы сохранить эти данные в тайне.

### Управление

Вставьте в адресную строку адрес сайта или полный путь к файлу `.html` или `.htm`. Вставленный адрес откроется автоматически. Если вводите адрес вручную, нажмите **Enter** или кнопку **Открыть**. Поддерживаются пути с пробелами и пути в кавычках. Если очистить адресную строку, текущая страница закроется.

- **+** или **Ctrl+T** открывает вкладку. **Ctrl+Tab** и **Ctrl+Shift+Tab** переключают вкладки, а **Ctrl+W** закрывает текущую. У каждой вкладки своя история и свой сеанс. По умолчанию фоновые вкладки сохраняют состояние страницы и продолжают выполнять таймеры и анимации без стандартных событий потери фокуса и изменения видимости.
- **F11** переключает полноэкранный режим браузера, а **Esc** возвращает оконный режим. При настройках защиты геометрии по умолчанию изменение размера окна, его разворачивание и нажатие **F11** масштабируют изображение страницы и сохраняют размер области просмотра в CSS-пикселях. При необходимости Anobrouser добавляет поля, чтобы сохранить пропорции.
- **Ctrl+L** выделяет адрес. **F5** или **Ctrl+R** перезагружает страницу.
- **Очистить сеанс** закрывает сайт и удаляет текущий профиль вместе с файлами cookie, хранилищем и историей навигации.

Кнопка **Данные сайта** открывает отдельную панель справа от окна браузера. В ней отображаются значения браузерных API и заголовки 40 последних исходящих запросов текущей вкладки. Кнопка **Настройки** открывает страницу настроек на всю область окна. Доступны восемь тем и интерфейс на английском, украинском или русском языке. По умолчанию используется английский. Кнопка **Применить** сохраняет изменения защиты и перезагружает открытые страницы.

Переключатель **Ручное управление в реальном времени** в разделе **Защита** добавляет к каждому пункту боковой панели выбор режима и поля для своих значений там, где они предусмотрены. Изменения вступают в силу на открытых страницах без перезагрузки. Режим **Автоматически** использует обычный переключатель защиты. При отключении ручного управления восстанавливается обычное поведение, а введённые значения сохраняются в настройках. Изменения разрешений и WebRTC действуют на последующие запросы и соединения.

Переключатель **Совместимость с нативными API** в разделе **Защита** предназначен для сайтов, которые проверяют дескрипторы браузерных API. В этом режиме используются нативные механизмы фокуса и геометрии Chromium, а ручные подмены на уровне страницы отключаются. Сетевые ограничения, блокировка разрешений, всплывающих окон и загрузок, а также приватная вставка остаются активными. Пока сайт использует полноэкранный режим HTML, Anobrouser сохраняет физический размер окна согласно выбранному стандартному разрешению и блокирует сворачивание, разворачивание и изменение размера, чтобы нативная геометрия окна оставалась согласованной. Чтобы покинуть страницу, переключитесь на другое приложение или вкладку.

Этот режим включён по умолчанию, в том числе после обновления с версии 1.1.0. При переходе окна браузера в режим F11 нативные координаты страницы остаются стабильными. Отключайте его только тогда, когда нужны ручные подмены на уровне страницы.

По умолчанию **Вставка и буфер обмена** обрабатывает **Ctrl+V** и **Shift+Insert** как обычный ввод текста. Страница получает введённый текст. Прямой доступ к системному буферу обмена через API остаётся заблокированным и при обычной вставке. В режиме **Своё значение** можно задать отдельный текст, который сайт сможет прочитать через API.

По умолчанию сайты видят один виртуальный монитор. В разделе **Размеры экрана и окна → Своё значение** можно настроить до восьми мониторов, задать разрешение каждого и выбрать активный монитор. Виртуальное окно может заполнять этот монитор, иметь фиксированный размер или подстраиваться под размер физического окна браузера в пределах виртуального монитора. При перемещении браузера боковая панель временно скрывается, если справа не хватает места.

Когда сайт включает полноэкранный режим HTML, он видит одинаковое стандартное разрешение для области просмотра и активного виртуального монитора. Параметр **Настройки → Внешний вид → Разрешение полного экрана сайта** по умолчанию автоматически выбирает ближайший стандартный размер. Здесь также можно выбрать фиксированный размер от 1280 × 720 до 3840 × 2160. В оконном режиме Anobrouser подстраивает пропорции окна под страницу в пределах рабочей области монитора. При изменении размера окна изображение масштабируется, а выбранное разрешение для сайта сохраняется.

По умолчанию Anobrouser вычисляет экранные координаты событий мыши по локальной позиции указателя на странице или во фрейме и виртуальной позиции окна. Перемещение указателя вычисляется в локальных координатах. Чтобы вернуть координаты Chromium, включите ручное управление и отключите **Виртуальные координаты мыши** в пункте **Выход курсора за пределы** боковой панели.

По умолчанию Anobrouser скрывает стандартные сигналы фокуса, видимости, геометрии окна и выхода указателя за пределы страницы. Оболочка удаляет заголовок `Referer` и своё название из User-Agent, ограничивает прямой UDP в WebRTC и блокирует запросы разрешений на геолокацию, доступ к камере и микрофону, захват экрана, определение состояния бездействия и чтение буфера обмена. Сеансы сайтов и журнал запросов хранятся в памяти. Настройки темы, языка и защиты портативной версии сохраняются в `Data\preferences.json`.

Сайты видят ваш IP-адрес, сетевые запросы и действия на странице. Они также могут анализировать паузы и другие косвенные признаки. Некоторые сайты, которым нужны отдельные окна для входа или заблокированные разрешения, могут работать лишь частично.

### Сборка из исходного кода

Тихая помощь доступна на обычной странице настроек после семи последовательных нажатий на тему «Океан» при каждом открытии настроек. Поддерживаются несколько API-профилей с приоритетами и автоматическим переключением, зашифрованные ключи, системный промпт, горячие клавиши, Debug-режим и ползунок прозрачности 1–100% для фона и текста подсказок. Исключение из снимков экрана необязательно и по умолчанию выключено.

В Windows x64 с Node.js 22.12 или новее и Python 3.12 выполните `npm ci`, чтобы установить зависимости. Для запуска из исходного кода используйте `npm start` или `Start.cmd`. Команда `npm test` запускает тесты Windows. Команда `npm run build:quiet-help` собирает Python-компонент. Команда `npm run package:windows` собирает Quiet Help и портативный ZIP-архив в каталоге `dist`.
