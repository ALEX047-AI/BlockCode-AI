"""Ошибки библиотеки."""


class LibraryError(Exception):
    pass


class NotAvailable(LibraryError):
    pass


class UnknownBook(LibraryError):
    pass
