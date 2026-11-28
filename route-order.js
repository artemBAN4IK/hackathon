const routeNumbers = new Intl.Collator("ru", { numeric: true, sensitivity: "base" });

function compareRoutes(a, b) {
    return routeNumbers.compare(String(a.number ?? a.id), String(b.number ?? b.id));
}

module.exports = compareRoutes;
