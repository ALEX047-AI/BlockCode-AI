"""Конечный автомат торгового аппарата: состояния, цепочки elif, словари."""

PRICES = {"чай": 30, "кофе": 45, "сок": 60}
COINS = (10, 20, 50)


class VendingMachine:
    def __init__(self):
        self.state = "idle"
        self.credit = 0
        self.sales = {}

    def insert(self, coin):
        if coin not in COINS:
            return "монета отклонена"
        if self.state == "idle":
            self.state = "has_credit"
        self.credit += coin
        return "кредит " + str(self.credit)

    def choose(self, product):
        if self.state == "idle":
            return "сначала внесите монеты"
        elif product not in PRICES:
            return "нет такого товара"
        elif self.credit < PRICES[product]:
            return "не хватает " + str(PRICES[product] - self.credit)
        else:
            change = self.credit - PRICES[product]
            self.credit = 0
            self.state = "idle"
            self.sales[product] = self.sales.get(product, 0) + 1
            return "выдан " + product + ", сдача " + str(change)


machine = VendingMachine()
actions = [("choose", "чай"), ("insert", 20), ("insert", 5), ("choose", "кофе"), ("insert", 50),
           ("choose", "кофе"), ("insert", 50), ("insert", 10), ("choose", "сок"), ("choose", "квас")]
for action, arg in actions:
    if action == "insert":
        print("insert", arg, "->", machine.insert(arg))
    else:
        print("choose", arg, "->", machine.choose(arg))
print("продажи:", machine.sales, "состояние:", machine.state)
