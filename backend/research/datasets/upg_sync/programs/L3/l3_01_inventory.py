class Item:
    def __init__(self, name, price, qty):
        self.name = name
        self.price = price
        self.qty = qty

    def total(self):
        return self.price * self.qty


class Inventory:
    def __init__(self):
        self.items = []

    def add(self, item):
        self.items.append(item)

    def value(self):
        s = 0
        for it in self.items:
            s += it.total()
        return s

    def cheapest(self):
        best = None
        for it in self.items:
            if best is None or it.price < best.price:
                best = it
        return best


inv = Inventory()
inv.add(Item("карандаш", 15, 10))
inv.add(Item("тетрадь", 40, 5))
inv.add(Item("ластик", 10, 3))
print("Стоимость:", inv.value())
print("Дешевле всего:", inv.cheapest().name)
