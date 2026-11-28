import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { analyze, toCsv } from './analytics.js';
import { loadTransportData } from './mock-provider.js';

const report = analyze(await loadTransportData());
const output = new URL('./output/', import.meta.url);
await mkdir(output, { recursive: true });
await writeFile(new URL('report.json', output), JSON.stringify(report, null, 2));
await writeFile(new URL('deviations.csv', output), toCsv(report.rows));
console.log('ДЕМО: синтетические данные, не статистика города.');
console.table(report.summary);
console.log(`Отчёты: ${fileURLToPath(output)}`);
console.log(`Замечаний к данным: ${report.issues.length}`);
