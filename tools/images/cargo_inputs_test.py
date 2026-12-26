import unittest

from cargo_inputs import closures


def package(name, *deps, version="1"):
    return {"name": name, "version": version, "dependencies": list(deps)}


def graph(*packages):
    return closures({
        "version": 4,
        "package": [
            package("herkules-bbs", "parser", "shared"),
            package("herkules-ai", "shared"),
            *packages,
        ],
    })


class CargoInputs(unittest.TestCase):
    def test_transitive_change_and_removal(self):
        old = graph(package("parser", "leaf"), package("leaf"), package("shared"))
        for new in (
            graph(package("parser", "leaf"), package("leaf", version="2"), package("shared")),
            graph(package("parser"), package("shared")),
        ):
            self.assertNotEqual(old["bbs"], new["bbs"])
            self.assertEqual(old["ai"], new["ai"])

    def test_shared_checksum_and_changed_edges(self):
        old = graph(package("parser", "shared"), package("shared"))
        changed = graph(package("parser", "shared"), dict(package("shared"), checksum="new"))
        for app in old:
            self.assertNotEqual(old[app], changed[app])
        rewired = graph(package("parser"), package("shared"))
        self.assertNotEqual(old["bbs"], rewired["bbs"])

    def test_version_disambiguation_does_not_change_unrelated_binary(self):
        old = graph(package("parser"), package("shared", "leaf"), package("leaf"))
        new = graph(package("parser", "leaf 2"), package("shared", "leaf 1"),
                    package("leaf"), package("leaf", version="2"))
        self.assertEqual(old["ai"], new["ai"])
        self.assertNotEqual(old["bbs"], new["bbs"])

    def test_unsupported_or_unresolved_inputs_refuse_selection(self):
        with self.assertRaises(ValueError):
            closures({"version": 5, "package": []})
        with self.assertRaises(ValueError):
            graph(package("parser"), package("shared"), package("shared", version="2"))
        with self.assertRaises(KeyError):
            graph(package("parser", "missing"), package("shared"))


if __name__ == "__main__":
    unittest.main()
