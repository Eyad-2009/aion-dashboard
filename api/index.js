// Vercel Serverless Function catch-all wrapper for /api/*
const { handleApiRequest } = require('../router');

module.exports = async (req, res) => {
  const url = new URL(req.url, `https://${req.headers.host || 'localhost'}`);
  let rawBody = '';
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
    if (req.body !== undefined && req.body !== null) {
      rawBody = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    } else {
      for await (const chunk of req) rawBody += chunk;
    }
  }
  const isHttps = req.headers['x-forwarded-proto'] === 'https' || process.env.VERCEL === '1';
  const result = await handleApiRequest({
    method: req.method,
    pathname: url.pathname,
    query: Object.fromEntries(url.searchParams.entries()),
    headers: req.headers,
    rawBody,
    isHttps,
    env: process.env
  });
  for (const [k, v] of Object.entries(result.headers)) res.setHeader(k, v);
  res.status(result.status).send(result.body);
};
