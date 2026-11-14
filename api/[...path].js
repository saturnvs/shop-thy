// Placeholder for the real backend. The Mini App calls /api/* for everything
// (catalog, profile, rewards). Until the FastAPI service is running somewhere,
// answer with JSON so the app can show a real message instead of choking on the
// SPA fallback HTML. Set VITE_API_URL to bypass this entirely.
module.exports = (req, res) => {
  res.statusCode = 503;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(
    JSON.stringify({
      detail:
        'The shop API is not connected yet. Start the FastAPI backend and set VITE_API_URL in Vercel to its address.',
    }),
  );
};
