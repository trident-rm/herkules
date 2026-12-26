"""Compare the complete locked dependency closure of each release binary."""

import json
import sys
import tomllib


def closures(lock):
    if set(lock) != {"version", "package"} or lock["version"] != 4:
        raise ValueError("unsupported Cargo.lock format")
    # A dependency can omit its source or version when the shorter name is unique.
    aliases = {}
    packages = {}
    for package in lock["package"]:
        name = package["name"]
        versioned = f"{name} {package['version']}"
        key = f"{versioned} ({package['source']})" if "source" in package else versioned
        for alias in {name, versioned, key}:
            aliases[alias] = None if alias in aliases else key
        packages[key] = package

    def resolve(alias):
        key = aliases[alias]
        if key is None:
            raise ValueError(f"ambiguous Cargo dependency {alias}")
        return key

    def reachable(root):
        result = {}
        pending = [resolve(root)]
        while pending:
            key = pending.pop()
            if key in result:
                continue
            package = packages[key].copy()
            dependencies = sorted(resolve(dep) for dep in package.get("dependencies", []))
            package["dependencies"] = dependencies
            result[key] = package
            pending.extend(dependencies)
        return result

    return {app: reachable(f"herkules-{app}") for app in ("bbs", "ai")}


if __name__ == "__main__":
    before = closures(tomllib.load(sys.stdin.buffer))
    with open("Cargo.lock", "rb") as current:
        after = closures(tomllib.load(current))
    print(json.dumps([app for app in after if before[app] != after[app]]))
