def gcd(a, b):
    while b:
        a, b = b, a % b
    return a


def table(nums):
    for a in nums:
        line = []
        for b in nums:
            line.append(str(gcd(a, b)))
        print(" ".join(line))


table([12, 18, 27, 30])
