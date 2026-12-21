size = 4
for i in range(1, size + 1):
    row = ""
    for j in range(1, size + 1):
        row = row + str(i * j) + " "
    print(row.strip())
