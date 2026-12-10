"""Модели: книга, читатель, студент."""


class Book:
    def __init__(self, isbn, title, year):
        self.isbn = isbn
        self.title = title
        self.year = year
        self.holder = None
        self.days = 0

    def is_available(self):
        return self.holder is None


class Member:
    def __init__(self, name):
        self.name = name
        self.books = []

    def limit(self):
        return 3

    def can_borrow(self):
        return len(self.books) < self.limit()

    def describe(self):
        return self.name + " (" + str(len(self.books)) + "/" + str(self.limit()) + ")"


class Student(Member):
    def __init__(self, name, group):
        super().__init__(name)
        self.group = group

    def limit(self):
        return 1

    def describe(self):
        return "студент " + self.group + ": " + super().describe()
