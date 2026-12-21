squares = [n * n for n in range(1, 8)]
print(squares)
evens = [s for s in squares if s % 2 == 0]
print(evens, sum(evens))
