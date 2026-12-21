class Book:
    def __init__(self, title, author, year):
        self.title = title
        self.author = author
        self.year = year


class Library:
    def __init__(self):
        self.books = {}
        self.loans = set()

    def add(self, book):
        self.books[book.title] = book

    def lend(self, title):
        if title not in self.books:
            return "нет такой книги"
        if title in self.loans:
            return "уже выдана"
        self.loans.add(title)
        return "выдана"

    def by_author(self, author):
        return sorted(b.title for b in self.books.values() if b.author == author)


lib = Library()
lib.add(Book("Война и мир", "Толстой", 1869))
lib.add(Book("Анна Каренина", "Толстой", 1877))
lib.add(Book("Идиот", "Достоевский", 1869))
print(lib.lend("Идиот"), lib.lend("Идиот"), lib.lend("Бесы"))
print(lib.by_author("Толстой"))
