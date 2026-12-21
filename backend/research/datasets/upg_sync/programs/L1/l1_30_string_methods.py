sentence = "  Блоки и код живут вместе  "
clean = sentence.strip()
print(clean.replace("код", "Python"))
print(clean.split())
print(clean.startswith("Блоки"), clean.find("код"))
print("-" * 10)
