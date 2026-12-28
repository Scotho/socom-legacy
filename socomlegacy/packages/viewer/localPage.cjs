'use strict';

// Local development only. Node preloads this before Vite can start the config
// compiler or Git. Keep the value in memory across config reloads, never in a
// child environment, a command argument or the browser's configuration.
const word = process.env.S2U_PAGE_SERVER_WORD;
for (const key of Object.keys(process.env)) {
  if (key.toUpperCase() === 'S2U_PAGE_SERVER_WORD') delete process.env[key];
}
if (!word || !/^[a-f0-9]{64}$/.test(word)) throw new Error('Missing local page server identity');
module.exports = () => word;
