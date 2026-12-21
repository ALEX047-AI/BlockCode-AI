limit = 100
total = 0
n = 1
while total + n <= limit:
    total += n
    n += 1
print("Сложено чисел:", n - 1, "сумма:", total)
