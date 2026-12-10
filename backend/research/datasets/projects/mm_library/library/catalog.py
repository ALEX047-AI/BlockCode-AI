"""Каталог: учёт книг и операций выдачи."""

from library.errors import NotAvailable, UnknownBook
from library.models import Member, Student


class Catalog:
    def __init__(self):
        self.books = {}
        self.members = []
        self.day = 0

    def add(self, book):
        self.books[book.isbn] = book

    def register(self, name):
        member = Member(name)
        self.members.append(member)
        return member

    def register_student(self, name, group):
        student = Student(name, group)
        self.members.append(student)
        return student

    def find(self, isbn):
        if isbn not in self.books:
            raise UnknownBook("нет книги " + isbn)
        return self.books[isbn]

    def lend(self, isbn, member):
        book = self.find(isbn)
        if not book.is_available():
            raise NotAvailable("книга " + isbn + " уже выдана")
        if not member.can_borrow():
            raise NotAvailable(member.name + ": превышен лимит")
        book.holder = member
        book.days = 0
        member.books.append(book)
        self.tick(10)

    def give_back(self, isbn, member):
        book = self.find(isbn)
        member.books.remove(book)
        book.holder = None

    def tick(self, days):
        self.day += days
        for book in self.books.values():
            if book.holder is not None:
                book.days += days
