// Paging for list endpoints. It is opt-in: a request without `page` behaves exactly as before
// (a plain list), so older screens keep working. With `page`, the response is an envelope.

const MAX_PAGE = 100000;

function parsePaging(query = {}, { defaultLimit = 25, maxLimit = 100 } = {}) {
  const wanted = query.page !== undefined;
  const page = Math.min(Math.max(parseInt(query.page, 10) || 1, 1), MAX_PAGE);
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || defaultLimit, 1), maxLimit);
  return { wanted, page, limit, skip: (page - 1) * limit };
}

function pageInfo(total, { page, limit }) {
  return { total, page, limit, pages: Math.max(1, Math.ceil(total / limit)) };
}

module.exports = { parsePaging, pageInfo };
