import { Button, FormField, Input, Select } from "@airline/ui";
import type { OperationalFieldsController, OperationalFieldsState } from "./fields-controller";
import styles from "./Fields.module.css";

/** The page Find is local. Each server search and sort uses separately granted metadata. */
export function QueryControls({ controller, state }: { controller: OperationalFieldsController; state: OperationalFieldsState }) {
  const fields = controller.searchFields();
  return <div className={styles.stack}>
    <FormField id="operational-page-find" label="Find record on current page">{props => <Input {...props} value={state.find} placeholder="Record, flight or scope" onChange={event => controller.find(event.target.value)} />}</FormField>
    <p className={styles.hint}>Search and sort fields count toward the twenty-field limit.</p>
    {state.filters.map((filter, index) => {
      const definition = fields.find(field => field.fieldId === filter.fieldId);
      return <div className={styles.queryRow} key={index}>
      <FormField id={`operational-search-field-${index}`} label={index ? `Search customer field ${index + 1}` : "Search customer field"}>{props => <Select {...props} value={filter.fieldId || "none"} options={[{ value: "none", label: "No filter" }, ...fields.filter(field => field.type.kind === "text").map(field => ({ value: field.fieldId, label: field.label }))]} onValueChange={value => controller.chooseFilter(index, value)} />}</FormField>
      {filter.fieldId && <FormField id={`operational-search-prefix-${index}`} label={index ? `Starts with ${index + 1}` : "Starts with"}>{props => <Input {...props} value={filter.value} maxLength={definition?.type.kind === "text" ? definition.type.maxLength : undefined} onChange={event => controller.filterValue(index, event.target.value)} />}</FormField>}
      {state.filters.length > 1 && <Button variant="ghost" onClick={() => controller.removeFilter(index)}>Remove search {index + 1}</Button>}
    </div>; })}
    <Button variant="secondary" disabled={state.filters.length >= 5} onClick={controller.addFilter}>Add search filter · {state.filters.length} / 5</Button>
    {state.sorts.map((sort, index) => <div className={styles.queryRow} key={index}>
      <FormField id={`operational-sort-field-${index}`} label={index ? `Sort customer field ${index + 1}` : "Sort customer field"}>{props => <Select {...props} value={sort.fieldId || "none"} options={[{ value: "none", label: "No sort" }, ...fields.map(field => ({ value: field.fieldId, label: field.label, disabled: state.sorts.some((other, offset) => offset !== index && other.fieldId === field.fieldId) }))]} onValueChange={value => controller.chooseSort(index, value)} />}</FormField>
      <FormField id={`operational-sort-direction-${index}`} label={index ? `Sort direction ${index + 1}` : "Sort direction"}>{props => <Select {...props} value={sort.direction} disabled={!sort.fieldId} options={[{ value: "asc", label: "Ascending" }, { value: "desc", label: "Descending" }]} onValueChange={value => controller.sortDirection(index, value)} />}</FormField>
      {state.sorts.length > 1 && <Button variant="ghost" onClick={() => controller.removeSort(index)}>Remove sort {index + 1}</Button>}
    </div>)}
    <Button variant="secondary" disabled={state.sorts.length >= 3} onClick={controller.addSort}>Add sort field · {state.sorts.length} / 3</Button>
  </div>;
}
