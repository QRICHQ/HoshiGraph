/** Default `dialog.input`: a prompt with a text field; an empty answer uses the default. */
import type { InputProps } from '@hoshigraph/plugin-sdk'
import { type ReactNode, useState } from 'react'

export function InputBox(props: InputProps): ReactNode {
  const [value, setValue] = useState('')
  return (
    <form
      className="hg-input"
      data-hg-block=""
      onSubmit={(event) => {
        event.preventDefault()
        props.submit(value.trim())
      }}
    >
      {props.prompt && <label htmlFor="hg-input-field">{props.prompt}</label>}
      <div className="hg-input-row">
        <input
          id="hg-input-field"
          // The input is the only thing the player can do at this point.
          // biome-ignore lint/a11y/noAutofocus: see above
          autoFocus
          autoComplete="off"
          maxLength={32}
          placeholder={props.defaultValue}
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
        <button type="submit">确定</button>
      </div>
    </form>
  )
}
