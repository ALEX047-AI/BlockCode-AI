years = [1900, 2000, 2023, 2024, 2100]
for year in years:
    leap = (year % 4 == 0 and year % 100 != 0) or year % 400 == 0
    print(year, "високосный" if leap else "обычный")
