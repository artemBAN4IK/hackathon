# SurgutBus

Стек: HTML, CSS, JavaScript, Node.js, Express, JSON.

## Запуск
1. Установите Node.js 22 или новее.
2. Откройте терминал в папке проекта.
3. Выполните `npm install`.
4. Выполните `npm start`.
5. Перейдите на http://localhost:3000.

По умолчанию сервер использует публичный API транспортного портала Сургута и гостевой доступ. На карте можно выбрать маршрут, посмотреть его остановки и позиции автобусов, а по клику на остановку получить прогноз. Позиции выбранного маршрута обновляются каждые 20 секунд. При сбое карта сохраняет последний успешный снимок до переключения маршрута или перезагрузки.

Для собственного экземпляра SmartTransport задайте на сервере `SMART_TRANSPORT_BASE_URL` (общий префикс перед путями команд), `SMART_TRANSPORT_TOKEN` (готовый токен) и при необходимости `SMART_TRANSPORT_REGION_ID` (по умолчанию `86002`). Для другого токена на городском портале достаточно задать `SMART_TRANSPORT_TOKEN`. Учётные данные храните вне репозитория.

Для запуска с демонстрационной аналитикой установите `TRANSPORT_SOURCE=demo`. В PowerShell выполните `$env:TRANSPORT_SOURCE = "demo"` перед `npm start`.

## API в режиме live
- GET /api/health
- GET /api/routes?search=45
- GET /api/routes/:id
- GET /api/buses?route=32
- GET /api/stops/:id/forecast
- GET /api/stops/:id/schedules?route=32&date=2026-11-29

Расписание по умолчанию сначала запрашивается через `getStationSchedules.php`. Если там пусто, сервер вызывает `getStationSchedulesFull.php`. Параметр `source=standard` или `source=full` позволяет проверить каждую команду отдельно. Дата по умолчанию определяется по времени Сургута. При отказе API ответ HTTP 502 содержит `upstream.status`, `upstream.reason` и `upstream.message`.

Параметры `:id` и `route` принимают внутренние ID из ответов API. Карточки задержек, пунктуальности и экспорт CSV доступны в демонстрационном режиме.

## Аналитика и история GPS

В режиме live анализируются выбранные маршруты. Тепловые карты показывают опоздания или интервалы между наблюдаемыми прибытиями. Доступна фильтрация по месяцу, типу дня, остановке и часам.

GPS-прибытия записываются в `data/analytics-history/` и восстанавливаются после перезапуска. Для размещения истории в другом каталоге задайте `ANALYTICS_HISTORY_DIR`. История начинает накапливаться после запуска мониторинга маршрута. Прогнозы в неё не записываются.

- GET /api/analytics/punctuality?routes=32
- GET /api/analytics/history?routes=32&month=2026-11&days=weekends&stop=315&from=12&to=18

## API в режиме demo
- GET /api/health
- GET /api/routes?search=45
- GET /api/stops
- GET /api/buses
- GET /api/alerts
- GET /api/stats
- GET /api/analytics/delays
- GET /api/analytics/heatmap
- GET /api/export.csv

Карта использует MapLibre GL JS и тайлы OpenStreetMap. Для отображения требуются интернет и браузер с WebGL.
Все маршруты, координаты, задержки и GPS-позиции в `data/db.json` демонстрационные, не являются официальными данными Сургута.
