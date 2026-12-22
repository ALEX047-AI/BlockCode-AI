// Очередь задач: структуры, методы, интерфейсы, горутины, select, defer.
package main

import (
	"errors"
	"fmt"
	"sync"
)

type Task struct {
	ID   int
	Name string
}

type Runner interface {
	Run(t Task) error
}

type printer struct {
	mu    sync.Mutex
	count int
}

func (p *printer) Run(t Task) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	if t.Name == "" {
		return errors.New("пустое имя")
	}
	p.count++
	fmt.Println(t.ID, t.Name)
	return nil
}

func main() {
	tasks := make(chan Task, 3)
	done := make(chan struct{})
	var r Runner = &printer{}
	go func() {
		for t := range tasks {
			if err := r.Run(t); err != nil {
				fmt.Println("ошибка:", err)
			}
		}
		close(done)
	}()
	for i := 0; i < 3; i++ {
		tasks <- Task{ID: i, Name: fmt.Sprint("t", i)}
	}
	close(tasks)
	select {
	case <-done:
		fmt.Println("готово")
	}
	switch n := len(tasks); {
	case n > 0:
		fmt.Println("остались")
	default:
		fmt.Println("пусто")
	}
}
