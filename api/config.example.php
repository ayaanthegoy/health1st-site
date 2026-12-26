<?php
// Copy this file to api/config.php on your Namecheap site and fill it in.
// config.php holds passwords: never share it. The website blocks visitors from opening it.
return [
    // An email account you create in cPanel > Email Accounts, e.g. bookings@thehealth1st.com.
    // Booking emails are sent FROM this address.
    // smtp_host: cPanel > Email Accounts > "Connect Devices" next to the account, under
    // "Secure SSL/TLS Settings" > Outgoing Server (looks like server123.web-hosting.com).
    'smtp_host' => 'mail.thehealth1st.com',
    'smtp_port' => 465,
    'smtp_user' => 'bookings@thehealth1st.com',
    'smtp_pass' => '',

    // Where booking requests are sent TO. Any inbox works (Gmail too).
    'notify_to' => 'you@example.com',

    // Name shown as the sender.
    'from_name' => 'Health1st website',

    // Password for the bookings list at thehealth1st.com/bookings (8+ characters, not your email password).
    'admin_password' => '',

    // Telegram alerts: create a bot with @BotFather, paste its token, then send your bot any message;
    // telegram_chat_id is your chat's id (open https://api.telegram.org/bot<token>/getUpdates after messaging the bot).
    'telegram_bot_token' => '',
    'telegram_chat_id' => '',

    // WhatsApp alerts and demo reminders (api/reminders.php, run by a cron job every 5 minutes).
    // Get a free key: save +000000000000 in your phone, send it the WhatsApp message
    // "I allow callmebot to send me messages", and paste the key it replies with.
    'whatsapp_phone' => '',   // your WhatsApp number with country code, e.g. +000000000000
    'callmebot_key' => '',
    // Your timezone: reminders and the /bookings page show demo times in it.
    'owner_timezone' => 'Pacific/Auckland',
];
