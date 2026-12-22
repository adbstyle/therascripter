import { Fragment, type Node as PMNode } from '@tiptap/pm/model'

/** Rebuilds `fragment` with every node of type `name` replaced by `map(node)`, in document order. */
export function mapNodes(
  fragment: Fragment,
  name: string,
  map: (node: PMNode) => PMNode
): Fragment {
  const nodes: PMNode[] = []
  fragment.forEach((node) => {
    if (node.type.name === name) nodes.push(map(node))
    else if (node.isLeaf) nodes.push(node)
    else nodes.push(node.copy(mapNodes(node.content, name, map)))
  })
  return Fragment.fromArray(nodes)
}
