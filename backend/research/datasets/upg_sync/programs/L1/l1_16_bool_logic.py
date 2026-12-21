age = 17
has_ticket = True
is_vip = False
can_enter = (age >= 18 or is_vip) and has_ticket
print("Вход разрешён:", can_enter)
print(not can_enter, age >= 16 and has_ticket)
