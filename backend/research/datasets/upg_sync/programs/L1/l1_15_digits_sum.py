number = 987654
digit_sum = 0
while number > 0:
    digit_sum += number % 10
    number //= 10
print("Сумма цифр:", digit_sum)
