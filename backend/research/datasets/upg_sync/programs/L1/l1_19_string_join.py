names = ["Анна", "Борис", "Вера"]
line = ", ".join(names)
print(line)
initials = ""
for name in names:
    initials += name[0]
print(initials.lower(), len(line))
