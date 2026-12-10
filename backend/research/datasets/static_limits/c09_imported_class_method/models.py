class Item:
    total = 0

    def __init__(self, name):
        self.name = name

    @classmethod
    def create(cls, name):
        Item.total += 1
        return cls(name)

    @classmethod
    def count(cls):
        return cls.total
