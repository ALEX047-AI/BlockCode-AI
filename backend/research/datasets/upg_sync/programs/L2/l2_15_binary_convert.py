def to_binary(n):
    if n == 0:
        return "0"
    bits = ""
    while n > 0:
        bits = str(n % 2) + bits
        n //= 2
    return bits


def from_binary(bits):
    value = 0
    for b in bits:
        value = value * 2 + int(b)
    return value


for number in [0, 5, 10, 255, 1024]:
    b = to_binary(number)
    print(number, b, from_binary(b) == number)
