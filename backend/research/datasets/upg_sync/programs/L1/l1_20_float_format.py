price = 199.99
qty = 3
discount = 0.15
total = price * qty * (1 - discount)
print("Итого: %.2f" % total)
print(f"{total:10.1f}|")
print(round(total, 1), int(total))
