// Lists every route the Express app serves, as "METHOD /api/path/{param}". Used to check that the API
// documentation covers all of them (tests/phase5.test.js).
function routeList(app) {
  const out = [];
  const walk = (stack, prefix) => {
    for (const layer of stack) {
      if (layer.route) {
        for (const method of Object.keys(layer.route.methods)) {
          if (method === "_all") continue;
          const p = (prefix + layer.route.path).replace(/\/+$/, "") || "/";
          out.push(`${method.toUpperCase()} ${p.replace(/:([A-Za-z]+)/g, "{$1}")}`);
        }
      } else if (layer.name === "router" && layer.handle.stack) {
        const src = layer.regexp.source; // e.g. ^\/api\/auth\/?(?=\/|$)
        const mount = src.replace(/^\^/, "").replace(/\\\/\?\(\?=\\\/\|\$\)$/, "").replace(/\\\//g, "/");
        walk(layer.handle.stack, prefix + mount);
      }
    }
  };
  walk(app._router.stack, "");
  return [...new Set(out)].sort();
}
module.exports = { routeList };
