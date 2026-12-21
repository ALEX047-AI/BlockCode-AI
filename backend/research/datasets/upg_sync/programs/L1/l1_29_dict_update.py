stock = {"яблоки": 10, "груши": 4}
stock["сливы"] = 7
stock["яблоки"] -= 3
for name, qty in sorted(stock.items()):
    print(name, qty)
print(len(stock), "наименования")
