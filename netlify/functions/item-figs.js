const { blGet } = require('./lib/bricklink');
const { json, errorResponse } = require('./lib/http');
const { requireAuth } = require('./lib/site-auth');

// GET /api/item-figs?no=973pb0511c01&color=4 — every minifig a part belongs to
// in that color, and the numbers of the sets it comes in (BrickLink's supersets).
exports.handler = requireAuth(async (event) => {
  try {
    const { no, color } = event.queryStringParameters || {};
    if (!no) return json(400, { error: 'Missing no' });
    const query = Number(color) > 0 ? `?color_id=${encodeURIComponent(color)}` : '';
    const groups = await blGet(`/items/PART/${encodeURIComponent(no)}/supersets${query}`);
    const figs = new Map();
    const sets = new Set();
    (Array.isArray(groups) ? groups : []).forEach((group) => {
      ((group && group.entries) || []).forEach((e) => {
        if (!e || !e.item) return;
        if (e.item.type === 'MINIFIG') figs.set(e.item.no, e.item.name || '');
        else if (e.item.type === 'SET') sets.add(e.item.no);
      });
    });
    return json(200, { figs: [...figs].map(([figNo, name]) => ({ no: figNo, name })), sets: [...sets] });
  } catch (err) {
    return errorResponse(err);
  }
});
