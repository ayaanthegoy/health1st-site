// Site settings — edit these before going live.
window.ALGO_CONFIG = {
  // Where the Book a demo form sends requests. api/book.php runs on Namecheap (PHP);
  // the local Node server (npm start) answers the same address for testing.
  BOOKING_ENDPOINT: "api/book.php",

  // Where the Contact us form sends messages (api/contact.php, same setup as bookings).
  CONTACT_ENDPOINT: "api/contact.php",

  // Address of the Node.js app that runs the chatbot and lead finder. On Namecheap this
  // matches the "Application URL" path in cPanel > Setup Node.js App (thehealth1st.com/app).
  // The local server (npm start) answers on /app too.
  APP_PATH: "/app",

  // Shown as a fallback if a booking request can't be sent, e.g. "hello@thehealth1st.com".
  CONTACT_EMAIL: ""
};
