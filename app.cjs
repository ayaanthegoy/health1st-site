// Start file for Namecheap (cPanel > Setup Node.js App). Its app runner loads the start file with
// require(), which can't load server.mjs directly on older Node versions, so this loads it instead.
import('./server.mjs').catch((error) => {
  console.error('Could not start server.mjs:', error);
  process.exit(1);
});
