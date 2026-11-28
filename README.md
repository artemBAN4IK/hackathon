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

Параметры `:id` и `route` принимают внутренние ID из ответов API. Карточки задержек, пунктуальности и экспорт CSV доступны в демонстрационном режиме.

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
