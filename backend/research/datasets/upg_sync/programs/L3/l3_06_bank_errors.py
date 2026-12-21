class BankError(Exception):
    pass


class InsufficientFunds(BankError):
    def __init__(self, need):
        super().__init__("не хватает " + str(need))
        self.need = need


class Account:
    def __init__(self, owner, balance=0):
        self.owner = owner
        self.balance = balance
        self.log = []

    def deposit(self, amount):
        if amount <= 0:
            raise BankError("сумма должна быть положительной")
        self.balance += amount
        self.log.append(("+", amount))

    def withdraw(self, amount):
        if amount > self.balance:
            raise InsufficientFunds(amount - self.balance)
        self.balance -= amount
        self.log.append(("-", amount))


acc = Account("Ира", 100)
operations = [("d", 50), ("w", 30), ("w", 500), ("d", -5), ("w", 20)]
for op, amount in operations:
    try:
        if op == "d":
            acc.deposit(amount)
        else:
            acc.withdraw(amount)
    except InsufficientFunds as e:
        print("Отказ:", e, e.need)
    except BankError as e:
        print("Ошибка:", e)
print(acc.balance, acc.log)
