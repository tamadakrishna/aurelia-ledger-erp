const express = require('express');
const path = require('path');

const { PUBLIC_DIR } = require('./src/config/appConfig');
const configRoutes = require('./src/routes/configRoutes');
const authRoutes = require('./src/routes/authRoutes');
const inventoryRoutes = require('./src/routes/inventoryRoutes');
const customerRoutes = require('./src/routes/customerRoutes');
const orderRoutes = require('./src/routes/orderRoutes');
const formRoutes = require('./src/routes/formRoutes');

const app = express();
const PORT = process.env.PORT || 3000;
const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

app.use(express.json({ limit: '5mb' }));
app.use(express.static(PUBLIC_DIR));

// API routes
app.use('/api', configRoutes);
app.use('/api', authRoutes);
app.use('/api', inventoryRoutes);
app.use('/api', customerRoutes);
app.use('/api', orderRoutes);
app.use('/api', formRoutes);

// SPA fallback
app.get('*', (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

if (require.main === module && !process.env.VERCEL) {
  app.listen(PORT, HOST, () => {
    console.log(`Enterprise ERP server listening at http://localhost:${PORT}`);
  });
}

module.exports = app;
