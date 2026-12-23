#!/usr/bin/env bash
# Make the deploy folder for the console copy: the console source from the snapshot, with the
# integrated-delivery module added to the console variant. The snapshot itself is only read.
#
#   ./assemble.sh [output folder]      default: build/ next to this script (git-ignored)
#   docker build -t idel-console build
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
source_tree="$repo/DIGIT-Frontend/health/micro-ui-react19"
module="$here/../console-module"
out="${1:-$here/build}"

[ -d "$source_tree/web/builds/console" ] || { echo "Console source not found at $source_tree" >&2; exit 1; }
case "$(cd "$(dirname "$out")" && pwd)/$(basename "$out")" in
  "$repo/DIGIT-"*|"$repo/health-"*) echo "Refusing to write into a snapshot folder: $out" >&2; exit 1 ;;
esac

rm -rf "$out"
mkdir -p "$out/health"
rsync -a --exclude node_modules --exclude /web/build --exclude '/web/packages/**/dist' "$source_tree" "$out/health/"
web="$out/health/micro-ui-react19/web"
rsync -a --exclude node_modules --exclude dist --exclude test --exclude .eslintrc.json "$module/" "$web/packages/modules/integrated-delivery/"
cp "$here/Dockerfile" "$here/nginx.conf" "$here/defaults.env" "$here/15-idel-env.envsh" "$out/"

python3 - "$web" <<'PY'
import json, sys
from pathlib import Path

web = Path(sys.argv[1])
NAME = "@egovernments/digit-ui-module-integrated-delivery"
FOLDER = "packages/modules/integrated-delivery"

# 1. The console variant's package.json: workspace, dependency, and a build step for the module.
path = web / "builds/console/package.json"
package = json.loads(path.read_text())
package["workspaces"].append(FOLDER)
package["dependencies"][NAME] = json.loads((web / FOLDER / "package.json").read_text())["version"]
step = " && cd ../health-hrms && npm run build"
script = package["scripts"]["build:packages"]
if not script.endswith(step):
    sys.exit("build:packages no longer ends with the health-hrms step; update assemble.sh")
package["scripts"]["build:packages"] = script + " && cd ../integrated-delivery && npm run build"
path.write_text(json.dumps(package, indent=2) + "\n")

# The module's lint and test tools are not needed to build the image; its tests are not copied either.
path = web / FOLDER / "package.json"
package = json.loads(path.read_text())
for tool in ("eslint", "eslint-config-react-app"):
    package["devDependencies"].pop(tool, None)
for name in ("lint", "test"):
    package["scripts"].pop(name, None)
path.write_text(json.dumps(package, indent=2) + "\n")


# 2. The console variant's index.js: enable the module code and start the module.
def once(text, old, new):
    if text.count(old) != 1:
        sys.exit(f"Expected exactly one place to edit in index.js, found {text.count(old)}: {old!r}; update assemble.sh")
    return text.replace(old, new)


path = web / "builds/console/index.js"
text = path.read_text()
text = once(text, '"PGR", "HRMS"];', '"PGR", "HRMS", "Project"];')
text = once(text, '      } catch (error) {\n        console.log("Error loading modules:", error);', '''        // Integrated delivery: registered as the "Project" module, which the tenant already enables.
        const integratedDelivery = await import(/* webpackChunkName: "integrated-delivery" */ "%s");
        if (integratedDelivery?.initIntegratedDeliveryComponents) {
          integratedDelivery.initIntegratedDeliveryComponents();
        }
      } catch (error) {
        console.log("Error loading modules:", error);''' % NAME)
path.write_text(text)
PY

echo "Assembled in $out"
echo "Next: docker build -t idel-console \"$out\""
