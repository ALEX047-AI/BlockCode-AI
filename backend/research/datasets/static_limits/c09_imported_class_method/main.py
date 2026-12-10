"""Вызов метода класса через импортированное имя и через модуль."""

import models
from models import Item


def via_import():
    return Item.create("a")


def via_module():
    return models.Item.create("b")


def main():
    a = via_import()
    b = via_module()
    print(a.name, b.name, models.Item.count())


main()
