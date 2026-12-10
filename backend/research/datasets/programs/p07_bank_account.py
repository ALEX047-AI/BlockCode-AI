"""Банковские счета: наследование, super(), исключения, finally."""


class InsufficientFunds(Exception):
    pass


class Account:
    def __init__(self, owner, balance=0):
        self.owner = owner
        self.balance = balance
        self.log = []

    def deposit(self, amount):
        if amount <= 0:
            raise ValueError("сумма должна быть положительной")
        self.balance += amount
        self.log.append(("deposit", amount))

    def withdraw(self, amount):
        if amount > self.balance:
            raise InsufficientFunds(self.owner + ": недостаточно средств")
        self.balance -= amount
        self.log.append(("withdraw", amount))

    def describe(self):
        return self.owner + ": " + str(self.balance)


class SavingsAccount(Account):
    def __init__(self, owner, balance=0, rate=0.05):
        super().__init__(owner, balance)
        self.rate = rate

    def add_interest(self):
        interest = round(self.balance * self.rate, 2)
        self.deposit(interest)
        return interest

    def describe(self):
        return "[сбер.] " + super().describe()


def transfer(source, target, amount):
    attempts = 0
    try:
        attempts += 1
        source.withdraw(amount)
        target.deposit(amount)
        return True
    except InsufficientFunds as exc:
        print("отказ:", exc)
        return False
    finally:
        print("попыток перевода:", attempts)


alice = Account("Алиса", 100)
bob = SavingsAccount("Боб", 50, 0.1)
print(transfer(alice, bob, 30))
print(transfer(bob, alice, 500))
print("проценты:", bob.add_interest())
for acc in [alice, bob]:
    print(acc.describe(), acc.log)
try:
    alice.deposit(-5)
except ValueError as exc:
    print("ValueError:", exc)
