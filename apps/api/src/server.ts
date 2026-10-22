/** Purpose: Start the API listener. Input: validated environment. Output: HTTP server. */
import { createApp } from './app.js';
import { readEnvironment } from './env.js';
const configuration = readEnvironment(process.env);
createApp().listen(configuration.PORT, configuration.HOST);
