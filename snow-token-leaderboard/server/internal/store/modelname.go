package store

import "strings"

func modelLeaf(name string) string {
	leaf := strings.TrimSpace(name)
	if index := strings.LastIndex(leaf, "/"); index >= 0 {
		leaf = leaf[index+1:]
	}
	if index := strings.IndexAny(leaf, ":@"); index > 0 {
		leaf = leaf[:index]
	}
	return strings.TrimSpace(leaf)
}

func ModelKey(name string) string {
	leaf := strings.ToLower(modelLeaf(name))
	leaf = strings.NewReplacer(".", "-", "_", "-").Replace(leaf)
	for strings.Contains(leaf, "--") {
		leaf = strings.ReplaceAll(leaf, "--", "-")
	}
	return strings.Trim(leaf, "-")
}

func ModelDisplay(name string) string {
	return modelLeaf(name)
}
