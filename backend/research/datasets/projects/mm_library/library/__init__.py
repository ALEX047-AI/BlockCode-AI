"""Пакет библиотеки: сборка каталога с начальными книгами."""

from library.catalog import Catalog
from library.models import Book


def build_catalog():
    catalog = Catalog()
    catalog.add(Book("111", "Война и мир", 1869))
    catalog.add(Book("222", "Мастер и Маргарита", 1967))
    catalog.add(Book("333", "Пикник на обочине", 1972))
    return catalog
