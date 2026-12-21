class TrafficLight:
    ORDER = ["красный", "красный-жёлтый", "зелёный", "жёлтый"]
    DURATION = {"красный": 3, "красный-жёлтый": 1, "зелёный": 4, "жёлтый": 1}

    def __init__(self):
        self.index = 0
        self.timer = 0

    @property
    def state(self):
        return self.ORDER[self.index]

    def tick(self):
        self.timer += 1
        if self.timer >= self.DURATION[self.state]:
            self.timer = 0
            self.index = (self.index + 1) % len(self.ORDER)
            return True
        return False


light = TrafficLight()
history = []
for t in range(12):
    if light.tick():
        history.append((t, light.state))
for t, s in history:
    print(t, s)
