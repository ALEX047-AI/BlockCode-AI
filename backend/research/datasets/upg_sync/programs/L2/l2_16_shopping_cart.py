PRICES = {"хлеб": 45, "молоко": 89, "сыр": 320, "чай": 150}


def line_total(item, qty):
    price = PRICES.get(item)
    if price is None:
        print("нет в продаже:", item)
        return 0
    return price * qty


def checkout(cart, coupon=0):
    subtotal = 0
    for item, qty in cart:
        subtotal += line_total(item, qty)
    if subtotal > 500:
        subtotal -= coupon
    return subtotal


cart = [("хлеб", 2), ("сыр", 1), ("кофе", 1), ("чай", 2)]
print("Итого:", checkout(cart, coupon=50))
print("Без купона:", checkout(cart))
