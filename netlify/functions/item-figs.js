const { blGet } = require('./lib/bricklink');
const { json, errorResponse } = require('./lib/http');
const { requireAuth } = require('./lib/site-auth');

// GET /api/item-figs?no=973pb0511c01&color=4 — every minifig a part belongs to
// in that color, and the numbers of the sets it comes in (BrickLink's supersets).
// With type=MINIFIG, the sets a fig comes in; setList has their names too.
exports.handler = requireAuth(async (event) => {
  try {
    const { no, color, type } = event.queryStringParameters || {};
    if (!no) return json(400, { error: 'Missing no' });
    const query = Number(color) > 0 ? `?color_id=${encodeURIComponent(color)}` : '';
    const groups = await blGet(`/items/${type === 'MINIFIG' ? 'MINIFIG' : 'PART'}/${encodeURIComponent(no)}/supersets${query}`);
    const figs = new Map();
    const sets = new Map();
    (Array.isArray(groups) ? groups : []).forEach((group) => {
      ((group && group.entries) || []).forEach((e) => {
        if (!e || !e.item) return;
        if (e.item.type === 'MINIFIG') figs.set(e.item.no, e.item.name || '');
        else if (e.item.type === 'SET') sets.set(e.item.no, e.item.name || '');
      });
    });
    return json(200, { figs: [...figs].map(([figNo, name]) => ({ no: figNo, name })), sets: [...sets.keys()], setList: [...sets].map(([setNo, name]) => ({ no: setNo, name })) });
  } catch (err) {
    return errorResponse(err);
  }
});
