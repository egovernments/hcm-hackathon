/**
 * The mock answers every call but saves nothing, so a notification marked as read comes back
 * unread. These two webpack-dev-server middlewares stand in front of it and remember, per user
 * and until the dev server stops, what was marked as read. For the mock only: the real service
 * keeps this itself.
 */
const PREFIX = "/report-service/v1";

const bodyOf = async (req) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
};

/** @param mock address of the mock */
module.exports = (mock = "http://127.0.0.1:4010") => {
  const readAtByUser = new Map();

  const readBy = (user) => {
    if (!readAtByUser.has(user)) readAtByUser.set(user, new Map());
    return readAtByUser.get(user);
  };

  /** Asks the mock, and changes only a successful answer: a refusal passes through as it is. */
  const handle = (path, change) => ({
    name: `mock${path}`,
    path: `${PREFIX}${path}`,
    middleware: async (req, res, next) => {
      if (req.method !== "POST") return next();
      try {
        const body = await bodyOf(req);
        const headers = { "Content-Type": "application/json" };
        ["auth-token", "prefer"].forEach((name) => req.headers[name] && (headers[name] = req.headers[name]));
        const answer = await fetch(`${mock}${path}`, { method: "POST", headers, body });
        let result = await answer.json();
        if (answer.ok) {
          const request = JSON.parse(body);
          result = change(request, result, readBy(request.RequestInfo.userInfo?.uuid));
        }
        res.statusCode = answer.status;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify(result));
      } catch (error) {
        res.statusCode = 502;
        res.end(`Report mock not reachable: ${error.message}`);
      }
    },
  });

  return [
    handle("/notifications/_search", (request, result, readAt) => {
      const all = result.notifications.map((item) => (readAt.has(item.id) ? { ...item, readAt: readAt.get(item.id) } : item));
      const unread = all.filter((item) => !item.readAt);
      const notifications = request.criteria.unreadOnly ? unread : all;
      return { ...result, notifications, totalCount: notifications.length, unreadCount: unread.length };
    }),
    handle("/notifications/_acknowledge", (request, result, readAt) => {
      // As in the contract: marking a read row again keeps the first time.
      request.ids.filter((id) => !readAt.has(id)).forEach((id) => readAt.set(id, new Date().toISOString()));
      return result;
    }),
  ];
};
