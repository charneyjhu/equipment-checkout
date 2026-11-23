const SITE_NAME = 'PCM Equipment Checkout';

function baseUrl() {
  return (process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, '');
}

module.exports = { SITE_NAME, baseUrl };
