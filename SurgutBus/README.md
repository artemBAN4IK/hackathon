# SurgutBus — full-stack демонстрационный проект

Стек: HTML, CSS, JavaScript, Node.js, Express, JSON.

## Запуск
1. Установите Node.js LTS.
2. Откройте терминал в папке проекта.
3. Выполните `npm install`.
4. Выполните `npm start`.
5. Перейдите на http://localhost:3000.

## API
- GET /api/health
- GET /api/routes?search=45
- GET /api/stops
- GET /api/buses
- GET /api/alerts
- GET /api/stats
- GET /api/analytics/delays
- GET /api/analytics/heatmap
- GET /api/export.csv

Карта использует Leaflet и OpenStreetMap, поэтому для её отображения нужен интернет.
Все маршруты, координаты, задержки и GPS-позиции в `data/db.json` демонстрационные, не являются официальными данными Сургута.
