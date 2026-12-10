"""Реэкспорт: функция определена в подмодуле, вызывается через пакет."""

import pkg
from pkg import helper


def main():
    print(pkg.helper(), helper())


main()
