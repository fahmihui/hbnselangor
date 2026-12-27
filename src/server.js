const { openDb } = require('./db');
const { createApp, malaysiaNow } = require('./app');
const { purge } = require('./simpan');

const port = Number(process.env.PORT) || 3000;
const db = openDb();
const clear = () => { try { for (const y of purge(db, malaysiaNow(Date.now()).date)) console.log(`Visitor details of ${y} deleted (kept 120 days after the event).`); } catch (e) { console.error('[hbn] purge', e); } };
clear();
setInterval(clear, 6 * 3600e3).unref();
createApp(db).listen(port, () => console.log(`HBN Selangor on http://localhost:${port}`));
