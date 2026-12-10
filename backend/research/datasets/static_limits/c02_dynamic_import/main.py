"""Динамический импорт плагинов по имени строки."""

import importlib


def load(name):
    return importlib.import_module("plugins." + name)


def main():
    for name in ["alpha", "beta"]:
        plugin = load(name)
        print(plugin.run())
    legacy = __import__("plugins.alpha", fromlist=["run"])
    print(legacy.run())


main()
