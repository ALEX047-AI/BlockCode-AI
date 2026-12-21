import random


class Customer:
    def __init__(self, ident, service):
        self.ident = ident
        self.service = service


class Cashier:
    def __init__(self):
        self.busy_until = 0
        self.served = 0

    def serve(self, now, customer):
        start = max(now, self.busy_until)
        self.busy_until = start + customer.service
        self.served += 1
        return start - now


random.seed(42)
cashier = Cashier()
waits = []
clock = 0
for i in range(8):
    clock += random.randint(1, 4)
    c = Customer(i, random.randint(2, 5))
    waits.append(cashier.serve(clock, c))
print("Ожидание:", waits)
print("Обслужено:", cashier.served, "среднее:", round(sum(waits) / len(waits), 2))
