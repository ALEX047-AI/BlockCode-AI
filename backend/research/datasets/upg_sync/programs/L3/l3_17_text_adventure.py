class Room:
    def __init__(self, name):
        self.name = name
        self.exits = {}
        self.items = []

    def link(self, direction, room):
        self.exits[direction] = room


class Player:
    def __init__(self, start):
        self.room = start
        self.bag = []

    def go(self, direction):
        if direction in self.room.exits:
            self.room = self.room.exits[direction]
            return "вы в комнате " + self.room.name
        return "туда пути нет"

    def take(self):
        if self.room.items:
            item = self.room.items.pop(0)
            self.bag.append(item)
            return "взят предмет " + item
        return "здесь пусто"


hall = Room("зал")
kitchen = Room("кухня")
cellar = Room("подвал")
hall.link("север", kitchen)
kitchen.link("вниз", cellar)
cellar.items.append("фонарь")
p = Player(hall)
for cmd in ["север", "запад", "вниз", "взять", "взять"]:
    if cmd == "взять":
        print(p.take())
    else:
        print(p.go(cmd))
print(p.bag)
