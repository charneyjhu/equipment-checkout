const SITE_NAME = 'PCM Equipment Checkout';
const SUPPORT_EMAIL = 'computermusic-staff@lists.jh.edu'; // shown in the header

function baseUrl() {
  return (process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, '');
}

module.exports = { SITE_NAME, SUPPORT_EMAIL, baseUrl };
