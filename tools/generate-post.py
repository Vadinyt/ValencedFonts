import json
from pathlib import Path

root = Path(__file__).resolve().parents[1]
index = json.loads((root / "index.json").read_text(encoding="utf-8"))
header = [
  "**Vadinyt Fonts & Plugins**",
  "Add this repository in Settings > Valenced > Plugins > Repositories:",
  "`https://raw.githubusercontent.com/Vadinyt/ValencedFonts/main/index.json`",
  "",
  "https://github.com/Vadinyt/ValencedFonts",
  "",
  "**Available add-ons**"
]
plugins = []
for plugin_id, entry in index["plugins"].items():
    version = entry.get("channels", {}).get("latest")
    if not version:
        continue
    if version not in entry.get("versions", {}):
        raise ValueError(f"{plugin_id}: latest version {version} missing from versions")
    description = entry.get("description", "").strip().rstrip(".")
    if len(description) > 100:
        description = description[:99].rsplit(" ", 1)[0] + "…"
    plugins.append({"id": plugin_id, "name": entry["name"], "version": version,
                    "short": description, "suffix": ""})
plugins.sort(key=lambda plugin: plugin["name"].casefold())
post = {"format": 1, "header": header, "footer": [], "plugins": plugins}
(root / "post.json").write_text(json.dumps(post, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(f"Generated post.json with {len(plugins)} add-ons")
