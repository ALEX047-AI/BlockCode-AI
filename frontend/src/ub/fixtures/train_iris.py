"""Обучение классификатора на таблице и небольшой нейросети."""
import pandas as pd
from sklearn.model_selection import train_test_split
from sklearn.metrics import accuracy_score
from sklearn.ensemble import RandomForestClassifier

data = pd.read_csv("iris.csv")
X = data.drop(columns=["species"])
y = data["species"]
X_train, X_test, y_train, y_test = train_test_split(X, y, test_size=0.25, random_state=42)

model = RandomForestClassifier(n_estimators=200)
model.fit(X_train, y_train)
pred = model.predict(X_test)
print("Точность:", accuracy_score(y_test, pred))

import torch
from torch import nn

net = nn.Sequential(
    nn.Linear(4, 16),
    nn.ReLU(),
    nn.Linear(16, 3),
)
optimizer = torch.optim.Adam(net.parameters(), lr=0.01)
loss_fn = nn.CrossEntropyLoss()
inputs = torch.tensor(X_train.values, dtype=torch.float32)
targets = torch.tensor(y_train.astype("category").cat.codes.values, dtype=torch.long)

for epoch in range(50):
    optimizer.zero_grad()
    loss = loss_fn(net(inputs), targets)
    loss.backward()
    optimizer.step()

torch.save(net.state_dict(), "iris.pt")
